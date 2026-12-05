# User profile and account management

Server: `server/src/modules/users/` (`account.service.ts`, `users.routes.ts`, `users.schemas.ts`),
`server/src/infrastructure/media/cloudinary.ts`. Client: `client/src/features/account/`.

Every endpoint acts on **the signed-in user only** (`/users/me`); no user ID is ever taken
from the request, so one user cannot read or change another's account.

## Endpoints (`/api/v1/users`)

| Method | Path                          | Auth                           | Purpose                                                    |
| ------ | ----------------------------- | ------------------------------ | ---------------------------------------------------------- |
| GET    | `/me`                         | bearer                         | Profile (`AuthUser`)                                       |
| PATCH  | `/me`                         | bearer                         | Update `name`, `phone`, `city`, `countryCode`, `bio`       |
| POST   | `/me/avatar/upload-signature` | bearer                         | Signed Cloudinary upload parameters                        |
| PUT    | `/me/avatar`                  | bearer                         | Store the uploaded image reference `{ publicId, version }` |
| DELETE | `/me/avatar`                  | bearer                         | Remove the photo                                           |
| POST   | `/me/email`                   | bearer + password              | Request email change → link to the new address (`202`)     |
| POST   | `/me/email/confirm`           | token                          | Apply the change from the emailed link                     |
| POST   | `/me/password`                | bearer + password              | Change password                                            |
| POST   | `/me/deletion`                | bearer + password + `"DELETE"` | Deactivate and schedule deletion                           |

Sessions are managed with the auth endpoints (`GET/DELETE /auth/sessions`,
`DELETE /auth/sessions/:id`, `POST /auth/logout-all`); see docs/authentication.md.

## Profile

- Editable fields only: `name` (1–80), `phone` (E.164, e.g. `+919876543210`), `city` (≤ 80),
  `countryCode` (ISO 3166-1 alpha-2, stored upper-case), `bio` (≤ 280). Empty strings clear a field.
- The request schema is **strict**: any other key (`email`, `status`, `platformRole`,
  `emailVerifiedAt`, `passwordHash`, …) is rejected with `400 VALIDATION_ERROR`, so attempts to
  change protected fields are visible rather than silently dropped. The database update uses
  an explicit allow-list as well.
- Responses are built by `toAuthUser()` (allow-list serializer): no hashes, tokens, security
  counters or Google IDs ever leave the API.
- Changes are audited (`user.profile_updated` with the field names, not values).

## Profile photo (Cloudinary)

Enabled only when `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET`
are all set; otherwise the upload endpoints answer `503 MEDIA_UPLOADS_DISABLED` and the UI
hides the uploader (`GET /auth/config` → `avatarUploadsEnabled`).

1. The client asks for a signature. The API signs `folder=eventra/avatars/<userId>`, a random
   `public_id`, `allowed_formats=jpg,jpeg,png,webp` and a timestamp (SHA-1 over the sorted
   parameters + API secret). The secret never leaves the server.
2. The browser uploads the file **directly to Cloudinary** (the file never passes through the
   API). The client also checks type and the 5 MB limit first.
3. The client sends back `{ publicId, version }`. The API accepts only IDs inside the user's
   own folder with the expected shape (`400 INVALID_IMAGE` otherwise) and stores a
   **reference** `{ provider, publicId, version }`, never a URL.
4. `avatarUrl` is built server-side:
   `https://res.cloudinary.com/<cloud>/image/upload/c_fill,g_face,w_256,h_256,f_auto,q_auto/v<version>/<publicId>`.

For production, also configure an upload preset or Cloudinary moderation if stricter size
limits or content checks are required (a signature can't cap file size).

## Email change

1. `POST /users/me/email { newEmail, password }`: re-authentication with the current password
   (Google-only accounts type their current email instead).
2. If the new address is free, a single-use link (1 hour) is sent **to the new address**.
   If it is taken, nothing is sent; the response is the same `202` either way.
3. `POST /users/me/email/confirm { token }` (works signed in or out) atomically consumes the
   token and sets the new, verified email. If someone claimed the address in the meantime,
   the unique index rejects it (`409 EMAIL_IN_USE`).
4. The **old** address receives a security notice.

## Password change

`POST /users/me/password { currentPassword, newPassword, confirmPassword }`:

- wrong current password → `401 INVALID_PASSWORD`; reused password → `400 PASSWORD_UNCHANGED`;
  new password must meet the shared policy;
- Argon2id hash updated, then **every other session is revoked** (the current device stays
  signed in), in one transaction; security notice email; audited;
- Google-only accounts (no password) → `409 PASSWORD_NOT_SET`: set one via "Forgot password".

## Account deletion policy

`POST /users/me/deletion { password | confirmEmail, confirmation: "DELETE" }`:

1. Re-authentication plus the typed `DELETE` confirmation (the UI's confirm button stays
   disabled until both are provided; focus starts on "Keep my account").
2. Other modules can block deletion (`409 DELETION_BLOCKED`), e.g. while the user is the sole
   owner of an organization (Module 08).
3. Immediately: status `deactivated` (sign-in refused), **all sessions revoked**,
   `deletionScheduledFor = now + 30 days`, audited, confirmation email.
4. During the 30-day grace period support can restore the account.
5. After it, `AccountService.anonymize(userId)` replaces the name, email (`deleted+<id>@deleted.invalid`),
   phone, location, bio, photo, password and Google link, and sets `anonymizedAt`. The user
   document **and its ID are kept**, so bookings, payments, invoices and audit history remain
   consistent. Nothing is cascade-deleted. A scheduled job will call `anonymize` for due
   accounts (index `deletion_due`); it is not scheduled yet.

## Frontend

| Route                        | Page                                                                                |
| ---------------------------- | ----------------------------------------------------------------------------------- |
| `/account/profile`           | Profile overview: photo, details, verification badge, sign-in methods, member since |
| `/account/profile/edit`      | Edit profile + photo upload                                                         |
| `/account/settings/personal` | Email change (and link to profile edit)                                             |
| `/account/settings/security` | Password change (or "set password by email" for Google-only)                        |
| `/account/settings/sessions` | Active devices, "This device", sign out one / all others                            |
| `/account/settings/account`  | Status and deletion request                                                         |
| `/confirm-email`             | Email-change confirmation link target                                               |

Profile data comes from TanStack Query (`['account','profile']`) and is mirrored into the
in-memory auth store after each change.
