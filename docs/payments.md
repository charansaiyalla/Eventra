# Payments (Razorpay)

Module 18.

## Manual setup (required to take real payments)

Payments are **disabled** until credentials are configured: the API answers
`503 PAYMENTS_DISABLED`, `GET /api/v1/payments/config` reports
`{ enabled: false }`, and the booking page says online payments aren't
available. Nothing is faked.

1. Create a Razorpay account and switch the dashboard to **Test Mode**.
2. _Account & Settings → API Keys → Generate test key_. Put in `server/.env`:
   ```
   RAZORPAY_KEY_ID=rzp_test_...
   RAZORPAY_KEY_SECRET=...
   ```
3. _Account & Settings → Webhooks → Add new webhook_:
   - URL: `https://<your-api-host>/api/v1/payments/webhooks/razorpay`
     (for local testing expose the API with a tunnel, e.g. ngrok or cloudflared);
   - secret: a long random string → `RAZORPAY_WEBHOOK_SECRET=...`;
   - events: `payment.authorized`, `payment.captured`, `payment.failed`,
     `order.paid`, `refund.created`, `refund.processed`, `refund.failed`.
4. _Payment capture settings_: automatic capture is recommended (Eventra also
   captures `authorized` payments itself).
5. Restart the API and the worker. Use Razorpay's test cards / UPI ids to pay.
6. For live payments: complete Razorpay KYC, generate **live** keys, use a new
   webhook secret, and keep `rzp_live_` keys only in the production secret store.

The key secret and webhook secret never leave the server; the browser receives
only the key id and a server-created order id.

## Model

`payments` — one Razorpay order per booking attempt: `bookingId`, `userId`,
`organizationId`, `eventId`, `providerOrderId` (unique), `providerPaymentId`
(unique), `amount` (paise, equals the booking total), `currency`, `status`
(`creating`, `creation_failed`, `created`, `pending`, `authorized`, `captured`,
`failed`, `abandoned`), `openForBooking` (unique partial: one open order per
booking), `method`, `signatureVerified`, `failure { code, description, reason,
source }`, `lastAttemptAt`, `capturedAt`, `failedAt`, `refundedAmount`,
`needsReview`/`reviewReason`. **No card or credential data is stored.**

`payment_webhook_events` — every accepted webhook by Razorpay event id
(unique), with a summary (ids, status only), processing status and errors.

`outbox_messages` — after-commit work (emails, refunds) written in the same
transaction as the state change and delivered by `outbox-dispatch`
(every 15 s, leased, retried with backoff, deduplicated).

## Flow

1. `POST /api/v1/bookings/:id/payment-order` (owner): booking must be
   `pending_payment`/`payment_failed` with a positive total, its hold still
   active, the event still published. A placeholder payment takes the
   per-booking lock **before** calling Razorpay; the order is created with the
   exact amount and currency and checked on return. Retries reuse the open
   order (also after a failed attempt — Razorpay allows new attempts on an order).
2. The browser opens Razorpay Checkout. Its success callback is **only a
   signal**: `POST /api/v1/payments/verify` re-computes the signature
   (HMAC-SHA256 of `order_id|payment_id` with the key secret, constant-time
   comparison), then **fetches the payment from Razorpay** and applies the
   provider's status. If Razorpay can't be reached, the booking is marked
   `paymentStatus: pending` (it can't expire meanwhile) and reconciliation
   finishes the job.
3. `POST /api/v1/payments/webhooks/razorpay` — signature over the **raw
   request body** (`X-Razorpay-Signature`, webhook secret); the raw bytes are
   kept by the JSON parser for this path only. Events are de-duplicated by
   `X-Razorpay-Event-Id`. Processing errors return 5xx so Razorpay retries.

### Applying provider state (callback, webhook and reconciliation share it)

- Unknown order → ignored. Amount or currency mismatch → never confirmed;
  flagged for review and a refund is queued.
- `authorized` → captured through the API first (uncertain capture → pending,
  reconciled later).
- `captured` → one transaction: payment `captured` (conditional, so only once)
  - `confirmPaidInSession`. Confirmed → confirmation email queued. If the hold
    had expired the tickets are **re-acquired** if still available; if not (or
    the booking was cancelled / already paid by another payment) the booking is
    **never confirmed**: it becomes `refund_pending` (`needsReview`) and a
    `refund.required` outbox message is written for the refunds module.
- `failed` → payment `failed` (only if no newer attempt/capture is known),
  booking `payment_failed`, failure email queued; the customer can retry.
- State only moves forward (`PAYMENT_STATUS_RANK`): delayed, duplicate or
  out-of-order events can't regress a captured payment.
- Razorpay is never called inside a MongoDB transaction.

### Reconciliation (`payment-reconcile`, every 2 min)

Open payments not updated for 2 minutes (and younger than 3 days) are checked
against `GET /orders/:id/payments`; every attempt is applied as above. This
covers missing/delayed webhooks, timeouts and a crash after the provider
succeeded. Orders still unpaid 30 minutes after the booking's hold expired are
marked `abandoned`, so the booking can expire.

## Frontend

The booking page (`/account/bookings/:id`) shows a payment panel for unpaid
bookings: hold countdown, **Pay ₹X** (creates the order, opens Razorpay
Checkout, loaded on demand from `checkout.razorpay.com`), verifying /
checking (polls the booking every 3 s while `paymentStatus` is `pending`),
failure with retry, and a clear message when payments aren't configured.
