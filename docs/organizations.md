# Organizations (tenants)

Server: `server/src/modules/organizations/`, `server/src/middleware/authorize.middleware.ts`.
Client: `client/src/features/organizations/`. Roles, permissions and team management:
[rbac.md](rbac.md).

An **organization** is a tenant: events, tickets, bookings and team data will all belong
to exactly one organization, and members only ever reach an organization's data through a
membership in it. A user can belong to (and own) several organizations.

## Data model

`organizations`: `name`, `slug` (unique, URL-safe), `description`, `logo` / `coverImage`
(Cloudinary references, not URLs), `contactEmail`, `contactPhone` (E.164), `website`,
`address` {line1, line2, city, state, postalCode, countryCode}, `socialLinks` {instagram, x,
facebook, linkedin, youtube}, `status`, `verification` {status, legalName,
registrationNumber, note, submittedAt/By, reviewedAt/By, rejectionReason}, `settings`
{visibility, timezone, currency, notifications}, `createdBy`, timestamps.

Indexes: `slug_unique`, `verification_queue` (status + submittedAt), `created_by`.

### Status and verification states

| Field                 | Values                 | Who changes it                                                                                                        |
| --------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `status`              | `active` ↔ `suspended` | Platform administrators only. A suspended organization is read-only for its members and its public profile is hidden. |
| `verification.status` | see below              | Members with `organization.settings.manage` submit; platform administrators review                                    |

```
unverified ──submit──▶ pending ──approve──▶ verified
                          │
                          └──reject (reason required)──▶ rejected ──resubmit──▶ pending
```

Transitions are defined once (`VERIFICATION_TRANSITIONS`) and applied with conditional
updates on the current state, so concurrent requests can't skip a step. **Creating an
organization never verifies it.** Anything else returns `409 INVALID_STATUS_TRANSITION`.

## Creation

`POST /organizations` (any signed-in user):

1. Strict validation: a client can't send `slug`, `status`, `verification` or `createdBy`.
2. Slug from the name: accents stripped, lower-case, `a-z0-9-`, max 50 characters,
   reserved words (`admin`, `api`, `settings`, …) suffixed with `-org`. Collisions get
   `-2`, `-3`, …; the unique index is the final arbiter (a race retries with the next
   free slug). The slug never changes when the name does.
3. One transaction creates the organization, the creator's **owner** membership
   (`isOwner: true`, system role `owner`) and the `organization.created` audit entry.
4. Guards: the same owner can't create two organizations with the same name
   (`409 ORGANIZATION_EXISTS`, catches double submissions); at most 10 owned organizations
   per user (`409 ORGANIZATION_LIMIT_REACHED`).

## Endpoints

| Method       | Path                                           | Permission                     | Purpose                                                                            |
| ------------ | ---------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------- |
| GET          | `/organizations`                               | signed in                      | My organizations (active + suspended memberships), with my role                    |
| POST         | `/organizations`                               | signed in                      | Create (creator becomes owner)                                                     |
| GET          | `/organizations/:id`                           | `organization.read`            | Organization + my membership (role, permissions, isOwner); allowed while suspended |
| PATCH        | `/organizations/:id`                           | `organization.update`          | Profile, contact, website, address, social links                                   |
| PATCH        | `/organizations/:id/settings`                  | `organization.settings.manage` | Visibility, time zone, currency, notification preferences                          |
| POST         | `/organizations/:id/images/upload-signature`   | `organization.update`          | Signed Cloudinary upload into `eventra/organizations/<id>`                         |
| PUT / DELETE | `/organizations/:id/images/:kind`              | `organization.update`          | Set/remove `logo` or `cover` (owned reference only)                                |
| POST         | `/organizations/:id/verification`              | `organization.settings.manage` | Submit or resubmit verification                                                    |
| GET          | `/organizations/public/:slug`                  | –                              | Public profile (visibility `public` and status `active` only)                      |
| POST         | `/admin/organizations/:id/verification/review` | `super_admin`                  | `{ decision: approve \| reject, reason }`                                          |
| POST         | `/admin/organizations/:id/status`              | `super_admin`                  | `{ status: active \| suspended }`                                                  |

The admin endpoints are the review **foundation**: the Super Admin interface is a later
module, and `platformRole: super_admin` is only ever set directly in the database. An
organization owner is not a platform administrator.

## Tenant isolation

- Every organization route goes through `authorize(permission)`. The organization ID in the
  URL is never trusted: the API looks up a membership for (that organization, the
  authenticated user) on **every request**.
- No membership (or `removed`) → **404 `ORGANIZATION_NOT_FOUND`**, the same as a
  non-existent organization, so other tenants can't even probe for existence. Malformed IDs
  also give 404.
- `suspended` membership → `403 MEMBERSHIP_SUSPENDED`; missing permission → `403 FORBIDDEN`.
- A custom role is only honoured if it belongs to the same organization.
- Responses are built by allow-list serializers; the public profile omits contact details,
  address lines, settings, verification data and membership information.

## Settings

| Setting         | Values                                                                                         |
| --------------- | ---------------------------------------------------------------------------------------------- |
| `visibility`    | `public` (public profile at `/organizations/public/:slug`) or `private`                        |
| `timezone`      | Any IANA time zone (validated)                                                                 |
| `currency`      | INR, USD, EUR, GBP, AED, SGD                                                                   |
| `notifications` | `teamChanges`, `bookingAlerts`, `weeklySummary` (stored now; used by the notifications module) |

## Account deletion

An owner can't delete their account (`409 DELETION_BLOCKED`, listing the organizations)
until ownership is transferred.

## Frontend

| Route                         | Page                                                                   |
| ----------------------------- | ---------------------------------------------------------------------- |
| `/organizer`                  | Onboarding (no organization) or redirect to the last used organization |
| `/organizer/new`              | Create organization                                                    |
| `/organizer/:id`              | Organization overview; actions shown according to my permissions       |
| `/organizer/:id/edit`         | Profile, contact, address, social links, logo and cover                |
| `/organizer/:id/settings`     | Visibility, regional settings, notifications                           |
| `/organizer/:id/verification` | Status, submission and resubmission                                    |

The sidebar's **organization switcher** lists every organization the user belongs to. The
last used organization ID is remembered locally as a UI convenience only; it is checked
against the user's memberships (and by the API) before use. Hiding buttons the user can't
use is UX only: the API enforces every permission.
