# Customer dashboard and wishlist

Module 15.

## Wishlist (`wishlist_items`)

One row per (user, event): `userId`, `eventId`, timestamps. Indexes:
`user_event_unique` (prevents duplicates, also under concurrent requests) and
`user_recent` (newest first). At most 500 saved events per user.

API (signed-in user only; every query is keyed by the authenticated user, so
there is no way to address someone else's list; `Cache-Control: private, no-store`):

| Method | Path                                            | Notes                                                  |
| ------ | ----------------------------------------------- | ------------------------------------------------------ |
| GET    | `/api/v1/users/me/wishlist?page&limit`          | newest first, paginated                                |
| GET    | `/api/v1/users/me/wishlist/status?eventIds=a,b` | which of ≤ 50 events are saved                         |
| PUT    | `/api/v1/users/me/wishlist/:eventId`            | idempotent; 201 when newly saved, 200 if already saved |
| DELETE | `/api/v1/users/me/wishlist/:eventId`            | idempotent                                             |
| GET    | `/api/v1/users/me/dashboard`                    | overview                                               |

- Only **published** events can be saved (`EVENT_NOT_FOUND` otherwise).
- The event's `stats.wishlistCount` / `stats.popularity` move by ±1 only when a
  row is actually inserted or deleted (upsert result / delete count), so
  retries and double clicks can't inflate trending.
- Saved events that were later cancelled, ended, unpublished or archived stay
  in the list with a `state` (`cancelled`, `ended`, `unavailable`) and no card
  data, so customers see what happened.

## Dashboard

`DashboardService` returns the wishlist count and upcoming saved events plus
`upcomingBookings` / `recentActivity` from a bookings provider registered by
the bookings module (Module 17). Until then (or until the customer books)
those sections are empty — nothing is fabricated. There is no notification
module yet, so the dashboard has no notifications area.

## Frontend

- `/account` — greeting, counts, upcoming bookings (empty state until real
  bookings exist), saved upcoming events, recent activity, account shortcuts.
- `/account/wishlist` — saved events with pagination, state for cancelled /
  ended ones, remove.
- `/account/bookings` — booking history (lists real bookings from Module 17).
- `WishlistButton` — heart toggle on event pages and search results
  (optimistic, rolled back on error; one batched status request per results
  page). Signed-out visitors are sent to sign in and returned to the page.
- Customer navigation: Overview, Bookings, Wishlist, Profile, Settings. The
  whole `/account` area is behind sign-in (the API enforces it regardless).
