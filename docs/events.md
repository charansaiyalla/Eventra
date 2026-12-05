# Events

Organizer event management (Module 10). Events belong to exactly one
organization; every organizer endpoint is scoped to the organization in the URL
and authorized against the caller's current membership (see `docs/rbac.md`).

## Model (`events`)

`modules/events/event.model.ts`. Key fields: `organizationId`, `title`, `slug`
(platform-unique, generated from the title, stable once published),
`summary` (≤ 280), `description` (≤ 10 000), `categoryId`, `subcategoryId`,
`categoryIds` (multikey copy used by filters and reference counting), `tags`,
`startsAt` / `endsAt` (UTC) + `timezone` (IANA), `salesStartAt` / `salesEndAt`,
`location` (normalized, see `docs/catalog.md`), `coverImage`, `gallery`
(Module 11), `policies` (`ageLimit`, `refundPolicyText`, `additionalInfo`),
`visibility` (`public` | `unlisted`), `status`, `isFeatured`, `pricing`
(denormalized summary maintained by ticketing), `publishedAt`,
`firstPublishedAt`, `cancellation { reason, cancelledAt, cancelledBy }`,
`archivedAt/By`, `createdBy`, `updatedBy`, `revision`.

`revision` is an optimistic-concurrency counter. Every update is a conditional
`findOneAndUpdate` on `(id, organizationId, status, revision)`; clients send
`expectedVersion` and get **409 `EVENT_CHANGED`** instead of overwriting someone
else's edit.

### Indexes

| Name                       | Keys                                                       | Serves                  |
| -------------------------- | ---------------------------------------------------------- | ----------------------- |
| `slug_unique`              | `slug`                                                     | public URLs             |
| `org_status_updated`       | `organizationId, status, updatedAt↓`                       | organizer list          |
| `org_starts`               | `organizationId, startsAt`                                 | organizer calendar      |
| `public_upcoming`          | `status, visibility, startsAt`                             | upcoming                |
| `public_city_upcoming`     | `status, visibility, location.cityKey, startsAt`           | city filter             |
| `public_category_upcoming` | `status, visibility, categoryIds, startsAt`                | category filter         |
| `public_featured_upcoming` | `status, visibility, isFeatured, startsAt`                 | featured                |
| `public_price`             | `status, visibility, pricing.minPrice, startsAt`           | price sort/filter       |
| `public_recent`            | `status, visibility, publishedAt↓`                         | recently published      |
| `org_public_upcoming`      | `organizationId, status, visibility, startsAt`             | organizer profile       |
| `category_refs`            | `categoryIds`                                              | category deletion guard |
| `event_text`               | text on title (10), tags (5), summary (3), description (1) | search                  |

Indexes are created by `pnpm --filter @eventra/server db:indexes` (auto-applied
in development only).

## Lifecycle

```
draft ──publish──▶ published ──cancel──▶ cancelled ──archive──▶ archived
  ▲                    │                                           ▲
  └────unpublish───────┤                                           │
  draft ──archive──────┴──archive (only after the event ended)─────┘
```

- New events are always drafts; drafts never appear publicly
  (`publicEligibility`: published + public + not ended).
- **Publish** requires (`GET …/readiness` lists issues): summary, description
  ≥ 30 chars, an active category, start in the future, end after start (≤ 30
  days), a consistent sales window, a location (city for physical events), plus
  checks registered by other modules (Module 12: at least one on-sale ticket
  type). Missing cover image is a warning.
- **Published events** stay editable but must remain publishable, can't move
  into the past, keep their slug, and date/location/time-zone edits are audited
  as `significantChanges`.
- **Unpublish** is refused once anything was sold (blockers registered by the
  commerce modules).
- **Cancel** (published only) records reason (10–1000 chars), actor and time,
  atomically stops sales (`pricing.available=false`; reservations re-check the
  status) and runs registered, idempotent cancellation handlers (Modules 16/19).
- **Archive** keeps the record read-only forever; a published event must have
  ended (otherwise cancel first).
- **Delete** only for drafts that were never published (`EVENT_NOT_DELETABLE`).
- **Duplicate** copies content into a new draft without dates.
- Cancelled and archived events are read-only (`EVENT_READ_ONLY`).
- Invalid transitions: 409 `INVALID_EVENT_TRANSITION`.

Audit actions: `event.created|updated|published|unpublished|cancelled|archived|deleted|duplicated`.

## API (`/api/v1/organizations/:organizationId/events`)

| Method | Path                                                              | Permission    |
| ------ | ----------------------------------------------------------------- | ------------- |
| GET    | `/` `?status&q&page&limit&sort=updated\|starts`                   | event.read    |
| POST   | `/` (creates a draft; only `title` required)                      | event.create  |
| GET    | `/:eventId`, `/by-slug/:slug`, `/:eventId/readiness`              | event.read    |
| PATCH  | `/:eventId` (partial, `expectedVersion`)                          | event.update  |
| DELETE | `/:eventId` (unpublished drafts)                                  | event.update  |
| POST   | `/:eventId/publish` `{ expectedVersion? }`, `/:eventId/unpublish` | event.publish |
| POST   | `/:eventId/cancel` `{ reason }`                                   | event.cancel  |
| POST   | `/:eventId/archive`                                               | event.update  |
| POST   | `/:eventId/duplicate`                                             | event.create  |

Times are ISO 8601 with offset; the client converts the organizer's wall-clock
input in the **event's** time zone (`client/src/lib/zoned-time.ts`).

## Frontend

- `/organizer/:orgId/events` — list with status tabs, title search, pagination.
- `/organizer/:orgId/events/new` and `/:eventId/edit` — five-step wizard
  (Basics, Details, Schedule, Location, Review). One form spans all steps, so
  switching steps never loses input; the step is in `?step=`; server
  validation errors jump to the step that owns the field; leaving with unsaved
  changes asks first.
- `/organizer/:orgId/events/:eventId` — preview, readiness checklist and the
  lifecycle actions the caller's permissions allow (publish / unpublish /
  cancel with reason / archive / duplicate / delete).
