# Organizer Studio and finance (Module 22)

## Navigation

Studio: **Dashboard, Events, Bookings, Attendees, Check-in, Finance, Team,
Settings** (Reports is added by Module 23). Organization: Profile, Venues,
Coupons, Refunds, Verification. Items appear by **granular permission**
(`event.read`, `booking.read`, `checkin.read`, `finance.read`, `team.read`),
never by role name; the API enforces the same permissions. The organization
switcher changes the URL; every request is re-authorized by the backend
(`authorize` loads the membership for `:organizationId`), so switching to an
organization you don't belong to returns 404.

## Dashboard — `GET /organizations/:orgId/studio/dashboard` (`organization.read`)

- events: counts per status, next five live events with sold/capacity (from
  ticket-type inventory) and check-ins (used tickets)
- sales (only with `booking.read`): bookings confirmed in 30 days, tickets
  issued in 30 days, valid tickets overall, open refund requests, five recent bookings
- revenue (only with `finance.read`): captured, refunded and net for 30 days and
  captured per day (Asia/Kolkata days)

## Event operations — `GET /studio/events/:eventId/summary` (`event.read`)

Per ticket type: price, capacity, sold, held, available. Bookings by state,
tickets issued, checked in, and (with `finance.read`) captured / refunded / net.
Shown on the organizer event page. `GET /studio/checkin-overview`
(`checkin.read`) lists current events with check-in counts for the Attendees
and Check-in studio pages.

## Bookings — `booking.read`

- `GET /organizations/:orgId/bookings?q&status&paymentStatus&eventId&from&to&needsReview&page&limit`
  (q matches reference, customer name or email)
- `GET /organizations/:orgId/bookings/:bookingId` — order, pricing, refunds,
  tickets; payment records only with `finance.read` or `refund.manage`.

## Finance — `finance.read`

| Figure          | Definition (integer paise, stored records only)                                         |
| --------------- | --------------------------------------------------------------------------------------- |
| Gross sales     | Σ booking subtotal (before discount/tax) of bookings **confirmed** in range             |
| Discounts / Tax | Σ booking discount / tax of the same bookings                                           |
| Captured        | Σ payment amount with status `captured`, by `capturedAt`                                |
| Refunded        | Σ refund amount with status `succeeded` (Razorpay confirmed), by `processedAt`          |
| Pending refunds | Σ open refunds (requested / approved / processing)                                      |
| Net             | Captured − Refunded (before fees)                                                       |
| Platform fee    | Captured × `PLATFORM_FEE_BPS` (BigInt, half-up) — **only when configured**, else `null` |
| Provider fee    | Always `null`: Razorpay fees/settlements are not received by this integration           |
| Exceptions      | Captured payments flagged `needsReview` (paid but unfulfillable)                        |

Also: by event (tickets, captured, refunded, net), by payment method, captured
and refunded per day. Ranges default to the last 30 days, at most 366 days.

- `GET /finance/summary?from&to&eventId`
- `GET /finance/ledger?from&to&eventId&page&limit` — payments (+) and refunds (−)
  merged with `$unionWith`, newest first
- `GET /finance/ledger.csv?from&to&eventId` — rate limited (10/min), max 50 000
  rows, UTF-8 BOM, CRLF. **Formula injection prevention:** any text cell
  starting with `= + - @`, tab or CR is prefixed with `'` (`server/src/utils/csv.ts`);
  amounts are written as numbers.

No settlement or payout data is shown: Eventra does not receive it. Settle and
reconcile payouts in the Razorpay dashboard.

## Pages

`/organizer/:orgId/dashboard`, `/bookings`, `/bookings/:bookingId`,
`/finance`, `/check-in`, `/attendees` (event pickers), plus the Operations panel
on each event. Charts are plain SVG (`components/charts/daily-bar-chart.tsx`):
single series, one hue, per-bar hover/focus values and a table view.

## Configuration

`PLATFORM_FEE_BPS` (optional, 0–5000): reporting only; Eventra never deducts fees.
