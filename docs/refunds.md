# Refunds and cancellations

Module 19.

## Policy (configurable per event, enforced by the API)

Eventra has no universal refund policy. Each event's organizer sets
`policies.refundRules` in the event wizard (Details step):

- `allowCancellation` — whether customers may cancel at all;
- `requiresApproval` — whether requests wait for the organizer;
- `tiers` (≤ 5) — "cancel at least _N_ hours before the start → refund _P_%"
  (basis points). The largest matching tier applies; nothing matches → not
  eligible.

Defaults: no customer cancellations, approval required. Event cancellations
by the organizer always refund in full, regardless of the policy. The public
event page shows the policy in plain words.

## Model (`refunds`)

`bookingId`, `paymentId`, `providerPaymentId`, `userId`, `organizationId`,
`eventId`, `amount` (paise), `currency`, `reason` (`customer_request`,
`event_cancelled`, `organizer_initiated`, `inventory_unavailable`,
`duplicate_payment`, `amount_mismatch`), `customerNote`, `status`,
`providerRefundId` (unique), `initiatedBy`, `approvedBy/At`,
`rejectedBy/At/rejectionReason`, `failure`, `attempts`, `processedAt`,
`releaseInventory`, `reserved`, `openForBooking`.

```
requested ─approve─▶ approved ─▶ processing ─▶ succeeded
    └─reject─▶ rejected               └──────▶ failed
```

`succeeded` is set **only when Razorpay reports the refund processed**
(webhook `refund.processed` or reconciliation) — requesting a refund never
marks anything refunded.

Payments gain `refundedAmount` and `refundReserved`; bookings gain
`refundedAmount` and `inventoryReleased`.

## Financial consistency

- **Reservation guard**: creating a refund reserves its amount with one
  conditional update — `refundedAmount + refundReserved + amount ≤ amount` —
  so concurrent or repeated refunds can never exceed the captured payment.
- **One open refund per booking** (unique partial index): duplicate clicks or
  racing requests get `409 REFUND_IN_PROGRESS`.
- **Exactly-once settlement**: `processing → succeeded` is a conditional flip;
  only that transaction moves `refundReserved` → `refundedAmount` and updates
  the booking. Duplicate webhooks are no-ops.
- **Failures** release the reservation and restore the booking state
  (`confirmed` / `partially_refunded`); nothing is marked refunded.
- **Booking state** is derived from refunds: open refund → `refund_pending`;
  fully refunded → `refunded`; partly → `partially_refunded`.
- Customer cancellations return the sold tickets to inventory once the refund
  succeeds (free bookings: immediately), exactly once (`inventoryReleased`).
- Every financial action is audited (`refund.created|approved|rejected|succeeded|failed`).

## Razorpay refunds

Razorpay is never called inside a transaction. Approved refunds are sent from
an after-commit step (outbox `refund.process` + an immediate attempt) with our
refund id as the `receipt`.

- Definite failure (4xx) → `failed`.
- **Uncertain** (timeout / 5xx) → stays `processing` without a provider id;
  `refund-reconcile` (every 2 min) lists the payment's refunds at Razorpay and
  attaches the one carrying our receipt — or, if Razorpay has none, safely
  retries the creation. A refund is therefore never created twice.
- `processing` refunds with a provider id are polled until processed/failed.
- Webhooks: `refund.processed`, `refund.failed`, `refund.created` (verified
  like payment webhooks, de-duplicated by event id).

## Flows

**Customer** (`/api/v1/bookings/:id/…`, owner only):
`GET refund-eligibility` (eligible, amount, tier, approval, reason when not),
`POST refunds { note? }` (free bookings are simply cancelled), `GET refunds`.

**Organizer** (`/api/v1/organizations/:org/…`):
`GET refunds?status&page` (`finance.read`),
`POST refunds/:id/approve`, `POST refunds/:id/reject { reason }`,
`POST bookings/:bookingId/refunds { amount?, releaseInventory?, note? }`
(full or partial; `refund.manage`). Tenant-scoped: other organizations' refunds
and bookings are 404.

**System**: `refund.required` (from payments: late payment without tickets,
duplicate payment, amount mismatch) creates an approved refund automatically.

## Event cancellation

When an organizer cancels an event (Module 10), in this order:

1. The status flips atomically: no new reservations, checkouts or payment orders.
2. Active holds are released (exactly once — Module 16 handler).
3. Outbox `event.cancelled.fanout` (and the `event-cancellation-sweep` every
   10 min, so it resumes after crashes): unpaid bookings → `cancelled` (coupon
   uses returned; bookings with a payment in flight are left to payment
   reconciliation, which refunds them); free bookings → `cancelled`; paid
   bookings → a full refund of the remaining balance (`event_cancelled`;
   a customer's pending request is superseded); every affected customer gets
   an email via the existing Resend integration.
4. Bookings, payments, refunds and audit history are kept.

## Frontend

- Booking page: cancellation & refunds panel — eligibility with the policy
  amount, request with optional reason, refund history with statuses
  (`Processing` until the provider confirms).
- `/organizer/:org/refunds`: tabs (to review, processing, refunded, failed,
  all), approve, decline with reason, failure details.
- Event page (organizer): bookings table with a **Refund** action (full or
  partial, optional ticket release).
- Event wizard → Details: cancellation policy editor.
