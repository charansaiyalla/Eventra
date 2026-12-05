# Reservations and inventory engine

Module 16. A reservation holds tickets of one ticket type for a customer while
they check out. Tickets reserved together (one checkout) share a `groupId` and
an expiry.

## Model (`reservations`)

`reference` (`RSV-…`), `groupId`, `userId`, `eventId`, `organizationId`,
`ticketTypeId`, `ticketName` (snapshot), `quantity`, `unitPrice` and
`totalAmount` (**integer paise, snapshotted** — later price changes never touch
a hold), `currency`, `status`, `expiresAt`, `bookingId`, `releasedAt`,
`confirmedAt`, `expiredAt`, `cancelledAt`, `cancelReason`, `activeHold`,
`idempotencyKey`. History is never deleted (no TTL index).

Indexes: `reference_unique`, `group`, `user_recent`, `status_expiry` (sweep),
`event_status`, `user_event_status`, `ticket_status`,
`one_active_hold_per_event` (unique, partial on `activeHold: true` — one
active checkout per customer and event, even under racing requests),
`user_idempotency_unique` (partial).

`customer_ticket_quotas` (`userId`, `ticketTypeId`, `held`) tracks tickets a
customer holds or bought per ticket type for the per-customer limit.

### States

```
active ──confirm──▶ confirmed     (payment verified; reserved → sold)
   │──expire──────▶ expired       (job or sweep;     reserved → available)
   └──cancel──────▶ cancelled     (customer / event; reserved → available)
```

Every transition is a conditional update on `status: 'active'`.

## Creating a hold (atomic)

`POST /api/v1/reservations { items: [{ ticketTypeId, quantity }] }` (≤ 5 ticket
types, optional `Idempotency-Key` header, rate limited, signed in).

1. Validation: event published and not ended, ticket types belong to it, each
   ticket `on_sale` (`saleState`: active, visible, inside the sales window),
   quantity within min/max per order, no other active hold for this event.
2. **One MongoDB transaction**, per ticket type:
   - quota: conditional `$inc held` only if `held ≤ perCustomerLimit − q`;
   - inventory: `updateOne({ availableQuantity: { $gte: q }, status: 'active', … },
{ $inc: { availableQuantity: −q, reservedQuantity: +q } })` — zero matches
     means sold out → the whole transaction aborts;
   - event re-checked as published inside the transaction;
   - reservation documents inserted.
3. Any failure (sold out, limit, insert error) aborts everything: inventory is
   never decremented without a reservation. The winner of the last ticket is
   whichever transaction commits first — not browser timestamps.
4. After commit: the expiry job is scheduled and the event's pricing summary
   refreshed (sold out is visible in discovery).

A retried request with the same `Idempotency-Key` returns the original hold.

## Expiry

- Hold time: `RESERVATION_TTL_MINUTES` (default 10, range 2–30).
- **BullMQ**: one delayed job per group on the `reservations` queue,
  `jobId = expire-<groupId>` (deduplicated), fired 1 s after the deadline,
  5 attempts with backoff. Processed by the worker process.
- **Release transaction**: flips each `active` reservation conditionally
  (`expiresAt ≤ now`), then returns its quantity (`reservedQuantity ≥ q` guard —
  an inconsistency aborts instead of going negative) and the customer quota.
  Only the transaction that flips a reservation releases it, so duplicate
  jobs, retries, a crash mid-way (transaction aborts, job retried), a job that
  runs after confirmation or cancellation, or a sweep racing a job never
  release twice.
- **Recovery**: the `reservation-expiry` maintenance task (every 30 s) expires
  anything overdue whose job was lost (Redis down, worker crash); holds are
  also expired lazily when their owner opens them or reserves again. Without
  Redis the API runs the sweep in-process.
- `reservation-reconcile` (every 5 min) cancels active holds on events that are
  no longer published (e.g. a crash between cancelling an event and running
  its handlers).

## Other operations

| Method | Path                                   |                                                                |
| ------ | -------------------------------------- | -------------------------------------------------------------- |
| GET    | `/api/v1/reservations/:groupId`        | owner only (others: 404); includes `serverTime` for countdowns |
| POST   | `/api/v1/reservations/:groupId/cancel` | idempotent                                                     |

Internal (used by checkout/payments inside their own transaction):
`confirmGroupInSession` (active → confirmed, reserved → sold, bumps
`stats.ticketsSold`/popularity) and `reacquireGroupInSession` (late payment:
re-takes inventory for an expired group only if still available).

Event cancellation releases all active holds immediately (registered
cancellation handler); ticket types with reservation history can't be deleted.

## Frontend

- Event page ticket panel: quantity steppers (respecting min/max/available and
  5 ticket types), subtotal (display only), **Reserve tickets** (sends an
  idempotency key; one key per selection), clear messages for sold out / sales
  ended / existing hold (with a "Resume that checkout" link). Signed-out
  visitors are sent to sign in first.
- `/checkout/:groupId` (signed in): held items with snapshot prices, total,
  countdown computed from the server's clock (`serverTime`), automatic refresh
  at zero (the server expires the hold), expired state with "Select tickets
  again", release tickets.
