# Public marketplace

Module 13: homepage feeds, public navigation and browse pages.

## Visibility rules

Every public query starts from `PublicEventsService.baseFilter()`:
`status = published`, `visibility = public`, `endsAt > now`, and the organizer
is **not suspended**. Drafts, unlisted, cancelled, archived and ended events
never appear. Public cards (`PublicEventSummary`) are built from an explicit
projection — no description, stats, revision, audit or organization IDs. An
organizer with a private profile is shown by name only (`slug: null`).

## API (public, `Cache-Control: public, max-age=30`)

| Method | Path                                                      | Notes                                                                              |
| ------ | --------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| GET    | `/api/v1/marketplace/home`                                | featured (6), trending (8), upcoming (12), cities (12), organizers (6) in one call |
| GET    | `/api/v1/marketplace/events/featured?limit`               | `isFeatured`, soonest first (≤ 24)                                                 |
| GET    | `/api/v1/marketplace/events/trending?limit`               | `stats.popularity > 0`, highest first (≤ 24)                                       |
| GET    | `/api/v1/marketplace/events/upcoming?limit&city&category` | soonest first (≤ 48); category includes subcategories                              |
| GET    | `/api/v1/marketplace/cities?limit`                        | cities with upcoming events, by count (≤ 24)                                       |
| GET    | `/api/v1/marketplace/organizers?limit`                    | public organizers with upcoming events, verified first (≤ 12)                      |
| POST   | `/api/v1/admin/events/:eventId/feature { isFeatured }`    | platform admins; only published events                                             |

All feeds are bounded and served by the `public_*` event indexes
(`public_featured_upcoming`, `public_trending`, `public_city_upcoming`, …).

**Trending** uses `stats.popularity = ticketsSold × 3 + wishlistCount`,
incremented atomically by wishlist (Module 15) and confirmed bookings
(Module 17). With no activity the trending row is simply empty; nothing is faked.

**Pricing** on cards (`priceFrom`, `priceTo`, `available`) is the event's
denormalized summary, refreshed on ticket changes, on publish / unpublish /
cancel, and every 5 minutes by `event-pricing-refresh`.

## Development seed data

```
pnpm --filter @eventra/server dev:seed
```

Creates categories, a demo organizer (`organizer@eventra.local`, password
appended to the git-ignored `server/.dev-credentials.txt`), four venues and ten
published events with tickets — through the real services. Idempotent; refuses
to run in production; no images, sales or popularity are invented. Use a
local database (it connects to `MONGODB_URI`).

## Frontend

- `/` — editorial hero with an asymmetric collage of real events (brand tiles
  while empty), search entry (→ `/events?q=`), featured, trending, upcoming,
  category browsing, city discovery, organizer highlights, organizer CTA, and
  an empty state when nothing is on sale.
- `/events` — upcoming events, filterable by `?city=` and `?category=`
  (Module 14 extends it to full search).
- `/categories`, `/cities` — browse pages.
- Public header: Home, Explore events, Categories, Cities, For organizers, and
  sign-in or the account menu depending on the session; mobile menu below `lg`.
- `EventCard` / `EventArtwork`: cover image, or a deterministic brand-palette
  tile when the event has no image.

## Search, event pages and organizer profiles (Module 14)

### `GET /api/v1/events` — public search

Query (all optional, validated by `discoveryQuerySchema`): `q`, `category`
(slug, includes subcategories), `city`, `countryCode`, `from` / `to`
(`YYYY-MM-DD` or ISO; events overlapping the range), `type`
(`offline|online|hybrid`), `minPrice` / `maxPrice` (paise, on the cheapest
ticket), `free` (`true` = free, `false` = paid), `available`, `featured`,
`organizer` (slug), `sort` (`relevance` (default with `q`) | `upcoming`
(default) | `recent` | `price_asc` | `price_desc`), `page` (≤ 100), `limit`
(≤ 50, default 12). Response: `PublicEventSummary[]` with
`meta.pagination` (counts capped at 5 000).

Strategy: keywords use the MongoDB **text index** (title ×10, tags ×5,
summary ×3, description ×1) — no unanchored regex scans; filters hit the
`(status, visibility, …)` compound indexes; every sort ends with `_id` for
stable pages. Search only returns published, public, not-ended events of
active organizers. (Atlas Search can replace `$text` later without changing
the API.)

### `GET /api/v1/events/:slug` — event page

Published events, public **or unlisted** (unlisted = not in search, reachable
by link), and cancelled events (so ticket holders see the reason). Drafts and
archived events are 404. Includes description, gallery, full location,
policies, organizer (public fields only), and only active, visible ticket
types with their `saleState` and remaining quantity. `Cache-Control: no-store`
because availability changes quickly.

### `GET /api/v1/organizers/:slug` — organizer profile

Active organizations with a public profile only: name, logo, cover,
description, website, social links, city, verified flag, and upcoming public
events. No contact details, members or internal data.

### Frontend

- `/events` — search bar, filter panel (sidebar on desktop, dialog on mobile):
  category, city (suggestions from live cities), date presets (today, this
  weekend, next 7 days) and custom range, format, free/paid and ₹ range,
  available only, featured only; sort; active-filter chips; clear all;
  pagination; loading / error / no-results states. **All filters live in the
  URL** (`search-params.ts`), so results are shareable and survive refresh;
  any filter change resets to page 1.
- `/events/:slug` — cover, title, category, date/time with time zone, venue
  and map link (coordinates when known, else the address; no geocoding),
  description, tags, gallery with viewer, policies, organizer card, ticket
  list with sale state and "only N left", share (Web Share API or copy link).
  The booking flow attaches to the ticket panel in Modules 15–16.
- `/organizers/:slug` — public profile with upcoming events.
