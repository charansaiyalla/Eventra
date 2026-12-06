# Digital tickets (Module 20)

A **digital ticket** (collection `tickets`, model `IssuedTicket`) is one admission
for one person. It is different from a **ticket type** (`ticket_types`, the
inventory a buyer chooses, see [tickets.md](tickets.md)).

## Issuance

- Tickets are created **only for confirmed bookings**, one per unit of quantity
  (a booking of 3 × General produces tickets 1, 2, 3).
- They are issued **inside the transaction that confirms the booking**: the paid
  path (`BookingsService.confirmPaidInSession`, called by payment capture via
  verify, webhook or reconciliation) and the free path (`BookingsService.create`).
  So a confirmed booking always has its tickets, and a rolled-back confirmation
  never leaves tickets behind.
- **Idempotent:** the unique index `(bookingId, sequence)` makes a second issuance
  impossible; issuance skips sequences that already exist.
- **Recovery:** the `ticket-issuance-sweep` maintenance task (every 5 min) issues
  tickets for confirmed bookings with `ticketsIssuedAt: null` (e.g. bookings
  confirmed before this module) and cancels valid tickets of cancelled events.
- Each ticket snapshots the ticket name, event title/slug/date/timezone, venue or
  online platform, holder name/email, unit price and currency. Later edits to the
  event or ticket type never change an issued ticket.

## QR credential

| Stored                              | Not stored                       |
| ----------------------------------- | -------------------------------- |
| `credentialNonce` (32 random bytes) | the credential / QR value itself |
| `credentialHash` = SHA-256(token)   | rendered QR images, PDFs         |

- The QR value is an opaque token: `EVT1.` + base64url(HMAC-SHA256(`TICKET_QR_SECRET`, nonce)).
  It contains no personal data, booking IDs or event IDs.
- A database leak alone cannot mint valid codes (the HMAC key lives only in the
  environment). Scanners (Module 21) hash the scanned value and look it up by
  `credentialHash` (unique index).
- `credentialNonce` and `credentialHash` are `select: false`; no API returns them.
- Rendering the code again ("regenerate") produces a new image of the **same**
  credential. Changing `TICKET_QR_SECRET` invalidates every issued code.
- The `TicketQrPresentation` endpoint only answers for **valid** tickets.

## Status lifecycle

```
valid ──check-in──▶ used ──audited reversal (Module 21)──▶ valid
  ├──▶ cancelled ──refund completes──▶ refunded
  ├──▶ refunded
  └──▶ revoked
```

| Trigger                                                     | Effect                                                    |
| ----------------------------------------------------------- | --------------------------------------------------------- |
| Full refund succeeds                                        | valid/cancelled → `refunded`                              |
| Customer cancellation (inventory released), any refund size | valid → `refunded` (or `cancelled` if free)               |
| Organizer partial goodwill refund (booking kept)            | tickets stay `valid`                                      |
| Refund requested but not yet processed                      | tickets stay `valid`                                      |
| Event cancelled                                             | valid → `cancelled` at once, later `refunded` per booking |
| Organizer revocation (`booking.manage`)                     | valid → `revoked`, with reason                            |
| Event archived                                              | no change (history); check-in rejects                     |

Used tickets are never changed by refunds or cancellation: the admission already
happened. Every bulk change and every revocation writes an audit record
(`tickets.issued`, `tickets.refunded`, `tickets.cancelled`,
`tickets.cancelled_for_event`, `ticket.revoked`).

## PDF and email

- `GET /tickets/:ref/pdf` and `GET /bookings/:id/tickets.pdf` render A5 PDFs with
  `pdfkit` **on demand, in memory**, for the owner only (`Cache-Control: no-store`),
  rate limited. Invalid tickets print their status instead of a code. PDFs are
  never stored in MongoDB or on disk.
- The ticket email (`email.tickets_issued`) is enqueued in the issuing
  transaction with dedupe key `tickets-issued:<bookingId>` and sent by the outbox
  dispatcher through Resend with idempotency key `tickets-issued-<bookingId>`, so
  a retry never sends twice. It lists ticket IDs and links to My Tickets; it
  never contains the QR credential.

## API

Customer (authenticated, owner only — other users get 404):

| Method | Path                                                         | Purpose                              |
| ------ | ------------------------------------------------------------ | ------------------------------------ |
| GET    | `/tickets?filter=upcoming\|past\|used\|cancelled&page&limit` | My tickets                           |
| GET    | `/tickets/:ref`                                              | Detail (`:ref` = id or `TKT-…`)      |
| GET    | `/tickets/:ref/status`                                       | Current status                       |
| GET    | `/tickets/:ref/qr`                                           | QR presentation (valid tickets only) |
| POST   | `/tickets/:ref/qr/regenerate`                                | Re-render the code (same credential) |
| GET    | `/tickets/:ref/pdf`                                          | One-ticket PDF                       |
| GET    | `/bookings/:bookingId/tickets`                               | A booking's tickets                  |
| GET    | `/bookings/:bookingId/tickets.pdf`                           | All tickets of a booking as PDF      |

Organizer (`/organizations/:organizationId`):

| Method | Path                               | Permission       |
| ------ | ---------------------------------- | ---------------- |
| GET    | `/issued-tickets?eventId&status&q` | `booking.read`   |
| POST   | `/issued-tickets/:ticketId/revoke` | `booking.manage` |

## Pages

- `/account/tickets` — My Tickets with Upcoming / Past / Used / Cancelled tabs.
- `/account/tickets/:ticketRef` — the QR code, details, Refresh code, Print
  (print stylesheet hides controls), Download PDF.
- Booking detail shows a Tickets panel with "Download all (PDF)"; the customer
  dashboard links to My Tickets.

## Configuration

`TICKET_QR_SECRET` (≥ 32 chars) is **required in production**. In development it
is derived from `JWT_REFRESH_SECRET` when unset (and generated per process if
that is unset too, in which case codes stop scanning after a restart).
