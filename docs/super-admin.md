# Super Admin and platform management (Module 24)

## Access

- Everything under `/api/v1/admin/*` requires `platformRole: super_admin`.
  `authenticate` re-reads the user (status and platform role) from MongoDB on
  every request, so a demotion or suspension applies to the next request.
- Promote the first super admin manually (there is intentionally no sign-up path):
  `db.users.updateOne({ email: "you@example.com" }, { $set: { platformRole: "super_admin" } })`
  on a verified, active account; further admins are managed in the UI.
- **Final-admin protection:** the last active super admin can't be suspended or
  demoted (`LAST_SUPER_ADMIN`), and nobody can suspend or demote themselves
  (`CANNOT_TARGET_SELF`). Demotion revokes all of the user's sessions.
- The admin UI (`/admin`) uses a violet accent and a persistent
  "Platform controls · actions are audited" banner so it can't be confused with
  organizer tools.

## Features and APIs (`/api/v1/admin`)

| Area                  | Endpoints                                                                                                                                                                                                                                                                               |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard             | `GET /dashboard` — platform analytics (Module 23) + work queues (pending verifications, event reviews, open event reports, pending reviews, payment exceptions, failed outbox jobs)                                                                                                     |
| Users                 | `GET /users?q&status&role`, `GET /users/:id`, `POST /users/:id/suspend` `{reason}`, `POST /users/:id/reactivate` `{reason}` — suspension sets status, reason and timestamp and revokes every session in one transaction. Responses never include password hashes, Google ids or tokens. |
| Admins                | `GET /admins`, `POST /users/:id/platform-role` `{role, reason}` (only active, email-verified users can be promoted)                                                                                                                                                                     |
| Organizations         | `GET /organizations?q&status&verification`, `GET /organizations/:id`, `POST /organizations/:id/verification` `{decision: approve\|reject\|request_info, message}`, `POST /organizations/:id/suspension` `{status, reason}`, `PUT /organizations/:id/subscription`                       |
| Event moderation      | `GET /moderation/events?q&status&reviewStatus&reported&suspended`, `GET /moderation/events/:id` (reports + history), `POST /moderation/events/:id/actions` `{action: approve\|reject\|request_changes\|unpublish\|suspend\|restore, note}`                                              |
| Reviews               | `GET /reviews`, `POST /reviews/:id/moderate` (Module 23)                                                                                                                                                                                                                                |
| Oversight (read-only) | `GET /oversight/bookings\|payments\|refunds\|tickets\|checkins`, `GET /oversight/exceptions` (payments/bookings needing review, failed refunds, failed outbox messages)                                                                                                                 |
| Plans                 | `GET /plans`, `POST /plans`, `PUT /plans/:id`                                                                                                                                                                                                                                           |
| Settings              | `GET /settings`, `PATCH /settings`                                                                                                                                                                                                                                                      |
| Audit log             | `GET /audit-logs?action&actor&organizationId&targetType&targetId&from&to`                                                                                                                                                                                                               |

Public: `GET /platform/status` (maintenance banner, sign-up availability, feature
flags) and `POST /events/:slug/report` (signed-in users, once per event).
Organizer: `POST /organizations/:orgId/events/:eventId/submit-review`
(`event.publish`) and `GET /organizations/:orgId/entitlements`.

## Event moderation

- Policy `eventModeration`: `none` (default) or `pre_publish`. With
  `pre_publish`, publishing fails the readiness check until a super admin
  approves; the organizer submits from the event page.
- `request_info` on organization verification sends the application back
  (`pending → rejected` with "More information needed: …"); the organizer
  resubmits through the existing flow.
- **Suspend** hides the event from every public surface (listings, search,
  detail page) and refuses new reservations; existing bookings and tickets are
  untouched. **Unpublish** is only allowed while nothing was sold.
- Every action is audited as `event.moderation.<action>` and shown as history.

## Plans and subscriptions

- `plans` (limits: `maxPublishedEvents`, `maxTeamMembers` — active/suspended
  members + pending invites —, `maxCampaignsPerMonth`; `null` = unlimited) and
  `subscriptions` (one per organization; `trial | active | past_due |
cancelled | expired`).
- A seeded default plan ("Free", unlimited until edited) applies when an
  organization has no entitled subscription.
- Limits are **enforced by the API**: publishing (readiness check), team
  invitations, campaign sends → `PLAN_LIMIT_REACHED`.
- **No recurring billing.** Super admins set plans and states manually. The
  hourly `subscription-sweep` only expires ended trials and marks ended paid
  periods `past_due`.

## Platform settings

Single document (`platform_settings`), cached 5 s per API instance:

- `maintenanceMode` (+ message): every non-GET request returns
  `503 MAINTENANCE_MODE` except `/auth/*`, `/admin/*`, `/health`, `/platform/*`
  and payment webhooks. Reads keep working.
- `registrationOpen`: email and Google sign-ups return `REGISTRATION_CLOSED`.
- `eventModeration`, `reviewModeration` (`pre` | `post`).
- Feature flags: `reviews`, `campaigns`, `analyticsTracking` (`FEATURE_DISABLED`).
- Every change is audited with the before/after values of the changed keys.

## Audit log

Append-only: Mongoose middleware rejects every update, replace and delete on
`auditlogs`, and there is no write API. New index `target_recent` supports
per-target history.
