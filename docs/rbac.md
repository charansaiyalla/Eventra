# RBAC and team management

Organization-scoped role-based access control. The permission catalog and the
system roles live in `shared/src/constants/permissions.ts` and are used by both
the API (enforcement) and the client (which controls to show). The client only
hides controls; every rule below is enforced by the API.

## Model

| Collection    | Purpose                                                                                                        |
| ------------- | -------------------------------------------------------------------------------------------------------------- |
| `roles`       | System roles (`organizationId: null`, synced from `SYSTEM_ROLES` at startup) and custom roles per organization |
| `memberships` | `(organizationId, userId)` unique; `roleId`, `status` (`active` / `suspended` / `removed`), `isOwner`          |
| `invitations` | Hashed token, invited email, role, status, expiry, resend counters                                             |

Indexes (see `index-registry.ts`): `memberships` unique `(organizationId, userId)` and a
unique partial index allowing **one owner per organization**; `roles` unique
`(organizationId, name)` with a case-insensitive collation; `invitations` unique
token hash and a unique partial index allowing one **pending** invitation per
`(organizationId, email)`.

## Permission matrix (system roles)

| Permission                               | Owner | Admin | Event Manager | Finance Manager | Check-in Staff |
| ---------------------------------------- | :---: | :---: | :-----------: | :-------------: | :------------: |
| organization.read                        |   ✓   |   ✓   |       ✓       |        ✓        |       ✓        |
| organization.update                      |   ✓   |   ✓   |               |                 |                |
| organization.settings.manage             |   ✓   |   ✓   |               |                 |                |
| team.read                                |   ✓   |   ✓   |       ✓       |        ✓        |                |
| team.invite                              |   ✓   |   ✓   |               |                 |                |
| team.manage                              |   ✓   |   ✓   |               |                 |                |
| team.remove                              |   ✓   |   ✓   |               |                 |                |
| role.manage                              |   ✓   |   ✓   |               |                 |                |
| event.create / update / publish / cancel |   ✓   |   ✓   |       ✓       |                 |                |
| event.read                               |   ✓   |   ✓   |       ✓       |        ✓        |       ✓        |
| ticket.read                              |   ✓   |   ✓   |       ✓       |        ✓        |       ✓        |
| ticket.manage                            |   ✓   |   ✓   |       ✓       |                 |                |
| booking.read                             |   ✓   |   ✓   |       ✓       |        ✓        |                |
| booking.manage                           |   ✓   |   ✓   |               |        ✓        |                |
| finance.read / refund.manage             |   ✓   |   ✓   |               |        ✓        |                |
| checkin.read                             |   ✓   |   ✓   |       ✓       |                 |       ✓        |
| checkin.scan                             |   ✓   |   ✓   |               |                 |       ✓        |

Ownership itself (transfer, protection from removal) is not a permission and
cannot be granted.

## Request authorization

`authorize(permission)` (in `middleware/authorize.middleware.ts`) runs on every
organization-scoped route: it loads the caller's membership, role and the
organization for `:organizationId`.

- Not a member (or membership removed) → **404 `ORGANIZATION_NOT_FOUND`**, so
  organization IDs can't be probed.
- Membership suspended → 403 `MEMBERSHIP_SUSPENDED`.
- Missing permission → 403 `FORBIDDEN`.
- Organization suspended → read-only (writes 403) unless the route opts in.

Every service query is additionally scoped by `organizationId`, so a member
ID / role ID / invitation ID from another organization is simply not found.

## Escalation rules (`modules/organizations/authority.ts`)

- **Subset rule:** you can only grant a role (invite, change role, create/edit a
  custom role) whose permissions are all ones you hold → 403 `PRIVILEGE_ESCALATION`.
- The owner role is never assignable → 403 `OWNER_ROLE_NOT_ASSIGNABLE`.
- The owner can't be changed, suspended or removed → 403 `OWNER_PROTECTED`.
- You can't change your own role or status → 403 `SELF_MANAGEMENT_FORBIDDEN`.
- You can't manage a member whose role holds permissions you lack.
- Ownership transfer: owner only, to an active member, in a transaction; the
  previous owner becomes Admin.
- The owner can't leave (409 `OWNER_CANNOT_LEAVE`) — transfer first. An owner
  also blocks their own account deletion while owning an organization.

## Invitation lifecycle

`pending → accepted | revoked | expired`

1. `POST /organizations/:id/invitations` (team.invite) creates a 7-day invitation
   (409 `ALREADY_MEMBER` / `INVITATION_EXISTS`) and emails a link
   `/invitations/accept#token=…`. Only a hash of the token is stored.
2. Resend issues a new token (old link stops working), throttled to once per 60 s
   (429 `RESEND_TOO_SOON`). Revoke sets `revoked`.
3. `POST /invitations/preview` (public, rate limited) shows organization, role,
   inviter and a masked email.
4. `POST /invitations/accept` (signed in) requires a verified email equal to the
   invited address (403 `INVITATION_EMAIL_MISMATCH`). The pending → accepted flip
   is conditional inside a transaction, so exactly one acceptance can succeed; a
   previously removed membership is reactivated with the new role.
5. Stale pending invitations are marked `expired` lazily when listed.

The client keeps the token in `sessionStorage` (never the URL) while the
invitee signs in or registers, then returns to `/invitations/accept`.

## Custom roles

Up to 25 per organization. Names are unique per organization
(case-insensitive). System roles are read-only (`SYSTEM_ROLE_READ_ONLY`).
Deleting a role that members hold returns 409 `ROLE_IN_USE` unless
`?reassignTo=<roleId>` names a role to move them to (subject to the subset rule).

## API

All under `/api/v1/organizations/:organizationId`:

| Method                | Path                                      | Permission  |
| --------------------- | ----------------------------------------- | ----------- |
| GET                   | `/members`, `/members/:id`                | team.read   |
| PATCH                 | `/members/:id/role`                       | team.manage |
| POST                  | `/members/:id/suspend`, `/reactivate`     | team.manage |
| DELETE                | `/members/:id`                            | team.remove |
| DELETE                | `/membership` (leave)                     | member      |
| POST                  | `/ownership/transfer`                     | owner       |
| GET                   | `/invitations`                            | team.read   |
| POST                  | `/invitations`, `/invitations/:id/resend` | team.invite |
| DELETE                | `/invitations/:id`                        | team.invite |
| GET                   | `/permissions`, `/roles`                  | team.read   |
| POST / PATCH / DELETE | `/roles`, `/roles/:roleId`                | role.manage |

Plus `/api/v1/invitations/preview` and `/api/v1/invitations/accept`.

Every change writes an audit entry (`team.*`, `role.*`).

## Frontend

- `/organizer/:id/team` — members (actions shown only when permitted), pending
  invitations (resend / revoke), invite dialog, leave organization.
- `/organizer/:id/team/members/:membershipId` — member details and role permissions.
- `/organizer/:id/team/roles` — roles grouped by permission area; custom role
  editor with permissions you don't hold disabled; delete with reassignment.
- `/invitations/accept` — invitation preview and acceptance.
