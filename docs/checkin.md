# QR check-in and attendee management (Module 21)

## Verification (server only)

Check-in always verifies against the API: **there is no offline mode**. Door
devices need an internet connection; when a request fails the scanner shows
"Not verified — don't admit" with a retry button (it never assumes success).

`POST /organizations/:orgId/events/:eventId/checkin/scan` `{ code, method }` runs:

1. authenticate the staff member (access token)
2. authorize `checkin.scan` in this organization (custom roles included)
3. the event must belong to the organization (else 404 — no cross-tenant probing)
4. validate input (`code` ≤ 200 chars, `method` camera | manual_entry)
5. accept only a credential (`EVT1.` + 43 chars) or a ticket ID (`TKT-` + 10)
6. hash the credential (SHA-256) — the raw value is never stored or logged
7. look the ticket up by `credentialHash` (or `ticketId` for typed entry)
8. a ticket of another organization is reported as `invalid` (no leak)
9. a ticket of another event of the same organization → `wrong_event` (not consumed)
10. event cancelled → `cancelled`; draft/archived → `invalid`
11. ticket status `used` / `refunded` / `cancelled` / `revoked` → that result
12. **one conditional update** `{ _id, eventId, status: 'valid' } → used` with
    `checkedInAt` and `checkedInBy`
13. if the update matched nothing, another scan (or a refund) won the race: the
    current status is reported (`already_used`, …)
14. append a `checkin_logs` entry and return the attendee summary

Result codes: `accepted`, `already_used`, `invalid`, `refunded`, `cancelled`,
`revoked`, `wrong_event`, `access_denied` (a 403 from step 2, shown by the scanner).

### Concurrency

Admission is a single-document atomic `findOneAndUpdate` conditioned on
`status: 'valid'`. MongoDB serializes writes to one document, so among any number
of simultaneous scans of the same code exactly one matches; the rest see
`already_used`. The DB test fires 12 parallel scans and asserts 1 accepted / 11
already used / 1 accepted log entry. No transaction or lock is needed.

## Check-in log (`checkin_logs`)

Append-only: every scan (accepted or rejected), manual check-in and reversal,
with organization, event, ticket (if matched), result, method
(`camera` | `manual_entry` | `manual` | `reversal`), staff user and name, reason
(reversals) and request ID. Indexes: `event_recent`, `ticket_history`,
`event_result`.

## Attendee management

| Method | Path (under `/organizations/:orgId/events/:eventId/checkin`)                        | Permission     |
| ------ | ----------------------------------------------------------------------------------- | -------------- |
| POST   | `/scan`                                                                             | `checkin.scan` |
| GET    | `/stats`                                                                            | `checkin.read` |
| GET    | `/logs?page&limit`                                                                  | `checkin.read` |
| GET    | `/attendees?q&filter=all\|checked_in\|not_checked_in\|void&ticketTypeId&page&limit` | `checkin.read` |
| GET    | `/attendees/:ticketId` (detail + history)                                           | `checkin.read` |
| POST   | `/attendees/:ticketId/check-in` (manual)                                            | `checkin.scan` |
| POST   | `/attendees/:ticketId/reverse` `{ reason }`                                         | `checkin.scan` |

- Manual check-in uses the same atomic transition as scanning.
- Reversal (`used → valid`) requires a reason (3–300 chars), is logged with
  method `reversal` and writes an `checkin.reversed` audit record.
- Stats: admissible (valid + used), checked in, remaining, voided, rejected
  scans, check-ins in the last hour, per ticket type.
- The scan endpoint is rate limited (240/min per client) to stop code guessing;
  credentials have 256 bits of entropy, so guessing is infeasible anyway.

## Pages

- `/organizer/:orgId/events/:eventId/check-in` — scanner. Camera via
  `getUserMedia` (rear camera preferred) decoded with the native
  `BarcodeDetector` when it supports QR, otherwise `jsqr` on a downscaled canvas
  frame every 200 ms; the same code is ignored for 4 s. States: camera off,
  waiting for permission, blocked (how to allow), no camera / insecure origin,
  start failure. Typed ticket-ID fallback, big colored result panel, vibration
  feedback, live counters (refreshed every 15 s) and recent scans.
- `/organizer/:orgId/events/:eventId/attendees` — search, status and ticket-type
  filters, pagination, detail dialog with history, manual check-in and reversal.
- Event detail shows **Check-in** (`checkin.scan`, published events) and
  **Attendees** (`checkin.read`) buttons. The `checkin_staff` system role has
  exactly `organization.read`, `event.read`, `ticket.read`, `checkin.read`,
  `checkin.scan`.

Camera access requires HTTPS (or `localhost`) — browsers block `getUserMedia`
on plain HTTP.
