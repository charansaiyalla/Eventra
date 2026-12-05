# Ticket types and inventory

Module 12: organizer-side ticket configuration and inventory. Reservations
(Module 16) and bookings (Module 17) move inventory; this module defines the
model, invariants and management API.

## Money

All amounts are **integer paise** (`₹1 = 100`). The API rejects fractional
values; the client converts typed rupees with string arithmetic
(`parseRupeesToPaise`, shared) and only uses division for display
(`formatPaise`). Currency is `INR`. Paid tickets cost at least ₹1; `0` means
free; the maximum is ₹10,00,000.

## Model (`ticket_types`)

`eventId`, `organizationId` (tenant scope), `name` (unique per event,
case-insensitive), `description`, `kind` (general, early_bird, vip, student,
group, complimentary, other), `price`, `currency`, `capacity`,
`availableQuantity`, `reservedQuantity`, `soldQuantity`, `salesStartAt`,
`salesEndAt`, `minPerOrder`, `maxPerOrder` (≤ 50), `perCustomerLimit`,
`visibility` (`visible` | `hidden`), `status` (`active` | `inactive`),
`displayOrder`, `revision`. At most 20 ticket types per event.
General admission only; no seat maps.

Indexes: `event_order` (eventId, displayOrder), `event_name_unique`,
`org_event`.

### Invariant

```
capacity = availableQuantity + reservedQuantity + soldQuantity   (all ≥ 0)
```

Every inventory write is a single conditional atomic update that preserves the
sum:

- **Capacity change**: `filter { capacity: <value read>, availableQuantity ≥ max(0, −Δ) }`,
  `update { $set capacity, $inc availableQuantity: Δ }`. Concurrent reservations
  can't be overwritten, capacity can never drop below reserved + sold
  (`409 CAPACITY_BELOW_COMMITTED`), and a lost race returns `409 TICKET_CHANGED`.
- **Reserve** (Module 16): `filter { availableQuantity ≥ q }`,
  `$inc { availableQuantity: −q, reservedQuantity: +q }`.
- **Deletion** is conditional on `reservedQuantity = 0 and soldQuantity = 0`
  (plus blockers registered by later modules); otherwise `TICKET_TYPE_IN_USE` →
  deactivate instead.

Prices may change after sales start (audited with from/to); bookings keep
their own price snapshot (Module 17).

## Sales rules

`saleState(event, ticket, now)` (`modules/tickets/sale-window.ts`) is the single
rule used by the UI and by reservations:

| State               | When                                             |
| ------------------- | ------------------------------------------------ |
| `event_unavailable` | event not published (draft, cancelled, archived) |
| `inactive`          | ticket inactive or hidden                        |
| `not_started`       | before the effective sales start                 |
| `ended`             | at/after the effective sales end                 |
| `sold_out`          | `availableQuantity = 0`                          |
| `on_sale`           | otherwise                                        |

The effective window is the narrowest of the event's and the ticket's windows,
and always closes when the event ends. Ticket windows must end by the event end.

## Event integration

- Publishing requires at least one active, visible ticket type.
- A published event keeps at least one active ticket type (`LAST_ACTIVE_TICKET`).
- Unpublishing is refused once anything was reserved or sold (`EVENT_HAS_SALES`).
- Ticket changes refresh the event's `pricing` summary (`minPrice`, `maxPrice`,
  `available`) used by discovery; the `event-pricing-refresh` maintenance task
  re-runs it every 5 minutes because sales windows open and close with time.
- Tickets of cancelled/archived events are read-only.

## API (`/api/v1/organizations/:org/events/:eventId/tickets`)

| Method | Path                                      | Permission    |
| ------ | ----------------------------------------- | ------------- |
| GET    | `/`, `/:ticketId`                         | ticket.read   |
| POST   | `/`                                       | ticket.manage |
| PATCH  | `/:ticketId` (`expectedVersion` optional) | ticket.manage |
| POST   | `/:ticketId/status { status }`            | ticket.manage |
| PUT    | `/order { ids }`                          | ticket.manage |
| DELETE | `/:ticketId`                              | ticket.manage |

## Frontend

The event wizard has a **Tickets** step and the event page a ticket section:
create/edit dialog (price in rupees, capacity, per-order and per-customer
limits, sales window in the event time zone, hidden), activate/deactivate,
reorder, delete, and an availability bar (sold / reserved / available).
