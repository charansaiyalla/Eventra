# Categories, locations and discovery

Module 09 foundation for the event marketplace.

## Categories

Platform-wide (not per organization). Managed by platform administrators
(`platformRole: super_admin`) at `/admin/categories`.

Model `categories` (`modules/catalog/category.model.ts`):

| Field                                    | Notes                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------- |
| `name`                                   | 2–60 chars; unique among siblings, case-insensitive                             |
| `slug`                                   | unique; generated from the name (`-2`, `-3` … on collision) or given explicitly |
| `description`                            | optional, ≤ 500                                                                 |
| `icon`                                   | one of `CATEGORY_ICONS` (shared) or null                                        |
| `image`                                  | Cloudinary reference in `eventra/categories/platform/`                          |
| `parentId`                               | one level of nesting only                                                       |
| `isActive`, `isFeatured`, `displayOrder` |                                                                                 |

Indexes: `slug_unique`, `parent_name_unique` (collation strength 2),
`active_order` `{ isActive, displayOrder, name }`.

Rules:

- **Deactivate, don't delete.** Deactivated categories disappear from public
  lists and can't be chosen for new events; events already using them keep the
  reference. A parent with active subcategories can't be deactivated
  (`CATEGORY_HAS_ACTIVE_CHILDREN`); a subcategory can't be activated under an
  inactive parent (`PARENT_INACTIVE`).
- Hard delete only for leaf categories nothing references
  (`CATEGORY_HAS_CHILDREN`, `CATEGORY_IN_USE`). Modules that reference
  categories register a counter via `categories.registerReferenceCounter()`.
- Every change is audited (`category.*`).

API:

| Method               | Path                                                     | Access               |
| -------------------- | -------------------------------------------------------- | -------------------- |
| GET                  | `/api/v1/categories`                                     | public — active tree |
| GET                  | `/api/v1/categories/:slug`                               | public               |
| GET / POST           | `/api/v1/admin/categories`                               | admin                |
| GET / PATCH / DELETE | `/api/v1/admin/categories/:id`                           | admin                |
| POST                 | `/api/v1/admin/categories/:id/status` `{ isActive }`     | admin                |
| PUT                  | `/api/v1/admin/categories/order` `{ ids }`               | admin                |
| POST                 | `/api/v1/admin/categories/images/upload-signature`       | admin                |
| PUT                  | `/api/v1/admin/categories/:id/image` `{ image \| null }` | admin                |

## Locations

One normalized shape (`EventLocation`, shared) for events and venues, built by
`modules/locations/location.ts`:

- `type`: `offline` | `online` | `hybrid`. Physical types require a supported
  country and a city; state codes and postal codes are validated against
  `SUPPORTED_COUNTRIES` (shared). India (`IN`, 36 states/UTs, 6-digit PIN) is the
  only country at launch; adding one is a data change.
- Normalization tidies names, upper-cases codes, derives `state`, `cityKey`
  (`"Navi Mumbai"` → `navi-mumbai`, used for matching) and `formattedAddress`.
- Coordinates are optional and stored only if supplied (also as GeoJSON `geo`
  for future 2dsphere queries). **No geocoding is performed**; a provider can be
  added later behind configuration.
- Online events drop address fields; the public `onlinePlatform` is a label,
  join links are attendee-only.

Client: `features/locations/LocationFields.tsx` (controlled, reusable) and
`location-utils.ts` (`emptyLocation`, `cleanLocation`).

## Discovery primitives

`modules/discovery/discovery.ts`:

- `discoveryQuerySchema` validates public filters: `q`, `category` (slug),
  `city`, `countryCode`, `from`, `to`, `type`, `minPrice` / `maxPrice` (paise),
  `free`, `available`, `featured`, `organizer` (slug), `sort`
  (`relevance | upcoming | recent | price_asc | price_desc`), `page` (≤ 100),
  `limit` (≤ 50).
- `publicEligibility(now)` — the only events ever public:
  `status: published, visibility: public, endsAt > now`.
- `buildDiscoveryQuery()` returns `{ filter, sort, projection, skip, limit, empty }`.
  Text search uses the MongoDB text index (`$text`), never unanchored regexes;
  every sort ends in `_id` for stable paging; unknown category/organizer slugs
  short-circuit to an empty result.

The event indexes that serve these queries are defined with the Event model
(Module 10, see `docs/events.md`).
