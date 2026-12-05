# Bookings, checkout and coupons

Module 17.

## Money rules

Integer paise everywhere (`modules/bookings/pricing.ts`). Percentages and tax
are basis points computed with exact integer (`BigInt`) arithmetic:
percentage discounts round **down**, tax rounds **half up**. A discount never
exceeds the subtotal and never leaves an unchargeable `0 < total < ₹1` (it is
reduced so ₹1 remains). Tax (`BOOKING_TAX_BPS`, default `0` = tax-inclusive
prices) applies to the discounted amount. The client never computes what is
charged: it shows the server's quote.

## Booking (`bookings`)

`reference` (`EVT-XXXXXXXX`, unambiguous alphabet), `userId`, `eventId`,
`organizationId`, `reservationGroupId` (**unique** — one booking per hold),
`reservationIds`, `items[]` snapshot (`ticketName`, `ticketDescription`,
`quantity`, `unitPrice`, `subtotal`), `quantity`, `subtotal`, `discount`, `tax`,
`taxBps`, `totalAmount`, `currency`, `coupon` snapshot (code, type, value),
`status`, `paymentStatus`, `refundedAmount`, `expiresAt` (= hold expiry),
`termsAcceptedAt`, `confirmedAt`, `cancelledAt`, `expiredAt`,
`idempotencyKey`, `needsReview` / `reviewReason`.

Later ticket price or coupon edits never change an existing booking.

### Booking status (separate from payment status)

```
pending_payment ─▶ confirmed | payment_failed | expired | cancelled
payment_failed  ─▶ pending_payment (retry) | confirmed | expired | cancelled
expired         ─▶ confirmed (late payment, tickets re-secured) | refund_pending (tickets gone)
confirmed       ─▶ refund_pending | partially_refunded | refunded | cancelled
refund_pending  ─▶ confirmed (refund rejected/failed) | partially_refunded | refunded
partially_refunded ─▶ refund_pending | refunded
cancelled, refunded: terminal
```

Payment status: `unpaid`, `pending`, `paid`, `failed`, `not_required` (free),
`refund_pending`, `partially_refunded`, `refunded`.

## Checkout flow

1. `POST /api/v1/checkout/quote { groupId, couponCode? }` — server-computed
   breakdown; an invalid coupon is returned as `couponError` (not an error).
2. `POST /api/v1/bookings { groupId, couponCode?, acceptTerms: true }` with an
   optional `Idempotency-Key` header. Requires the caller's own **active,
   unexpired** hold (`RESERVATION_EXPIRED` otherwise) on a published event.
   One transaction: insert the booking (snapshots), claim the coupon use
   (conditional — see below) and, for **free** orders, confirm the hold
   immediately (reserved → sold) so the booking is `confirmed` /
   `not_required`. Paid orders are `pending_payment` / `unpaid`.
   Duplicate requests (same group, same key, or racing) return the same
   booking — the unique index on `reservationGroupId` decides races.
3. `GET /api/v1/bookings`, `GET /api/v1/bookings/:id` (owner only),
   `POST /api/v1/bookings/:id/cancel` (unpaid only; releases the hold and the
   coupon use; refused while a payment is processing).
4. `booking-expiry` maintenance task (every minute): unpaid bookings past the
   hold + 2-minute grace become `expired` and release their coupon use and hold.
   Bookings with a payment in progress are left to payment reconciliation.
5. `confirmPaidInSession` (used by the payments module inside its
   transaction): confirms the hold; if the hold already expired it tries to
   **re-acquire** the same tickets; if they're gone it returns
   `inventory_unavailable` and the booking is **never** confirmed without
   inventory (payments then refunds / flags it for review).

## Coupons (`coupons`, `coupon_redemptions`, `coupon_customer_uses`)

Per organization: `code` (unique per organization), `discountType`
(`fixed` paise | `percentage` basis points ≤ 10 000), `discountValue`,
`eventIds` (empty = all the organization's events; only its own events can be
targeted), `startsAt`, `expiresAt`, `minPurchaseAmount`, `maxDiscountAmount`,
`totalRedemptionLimit`, `perCustomerLimit` (default 1), `redemptionCount`,
`isActive`.

Validation (server only): exists for this event's organization, active,
started, not expired, applies to the event, minimum purchase met, limits not
reached. Inside the booking transaction the use is claimed with conditional
updates — `redemptionCount < totalRedemptionLimit` and
`used < perCustomerLimit` — so concurrent checkouts can't oversubscribe a
coupon; a failed claim aborts the whole booking. A `coupon_redemptions` row
(`reserved` → `redeemed` on confirmation, or `released` exactly once when the
booking expires/cancels) gives uses back.

Organizer API (`/api/v1/organizations/:org/coupons`): `GET` (ticket.read),
`POST`, `PATCH /:id` incl. `isActive` (ticket.manage). Audited.

Organizer bookings: `GET /api/v1/organizations/:org/events/:eventId/bookings`
(booking.read, tenant-scoped; customer name and email only).

## Frontend

- `/checkout/:groupId`: hold summary + countdown, discount code (server
  quote), payment summary (subtotal / discount / tax / total from the server),
  terms checkbox, **Continue to payment** (or **Confirm booking** when free),
  idempotent submission.
- `/account/bookings` (real history) and `/account/bookings/:id` (status,
  payment status, snapshot breakdown, cancel while unpaid; the payment panel is
  added by Module 18).
- `/organizer/:org/coupons`: list, create/edit (percent entered as e.g.
  `12.5` → 1250 bps, rupees → paise), activate/deactivate, usage counts.
- Organizer event page: bookings table.
