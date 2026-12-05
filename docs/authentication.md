# Authentication and sessions

Server: `server/src/modules/auth/` (+ `users/`, `audit/`, `middleware/authenticate.middleware.ts`,
`middleware/csrf.middleware.ts`). Client: `client/src/features/auth/`, `client/src/stores/auth-store.ts`.

## Overview

| Piece                        | Where it lives                                                                           | Lifetime                                                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Password                     | Argon2id hash in `users.passwordHash` (m=19 MiB, t=2, p=1)                               | Until changed                                                               |
| Access token                 | JWT (HS256), **in browser memory only**                                                  | 15 min (`ACCESS_TOKEN_TTL_SECONDS`)                                         |
| Refresh token                | 256-bit random value in an **HTTP-only cookie**; only its HMAC-SHA256 hash in `sessions` | Rotated on every use; session ends after 30 days (`REFRESH_TOKEN_TTL_DAYS`) |
| Session                      | `sessions` document (one per sign-in = one refresh-token family)                         | Until logout, revocation or expiry                                          |
| Email tokens (verify, reset) | 256-bit random value in an emailed link; HMAC hash in `verificationtokens`               | 24 h verify / 30 min reset; single use                                      |

Plaintext secrets never appear in the database, logs or JSON responses. Token hashes use
HMAC with `JWT_REFRESH_SECRET` (a database leak alone can't be used to look tokens up).

## Flows

### Registration (`POST /auth/register`)

1. Validate name, email (normalized: trimmed, lower-case), password policy (≥ 10 chars, a
   letter and a digit; shared in `@eventra/shared` `PASSWORD_POLICY`), confirmation, terms.
2. Hash the password **before** looking up the email (equal timing either way).
3. New email: in one transaction create the user (unverified) + a verification token +
   audit entry; then send the verification email.
4. Existing email: no second account. The owner receives an "account exists" email (or a
   fresh verification link if the account is still unverified).
5. The response is **always `202`** with the same message, so registration can't be used to
   discover accounts. Concurrent duplicate sign-ups are settled by the unique email index.

### Email verification

- Link: `https://<client>/verify-email#token=<token>`. The token is in the URL **fragment**,
  so it is never sent to servers, proxies or `Referer`; the page removes it from the address
  bar and POSTs it to `/auth/verify-email`.
- The token is bound to the user **and the address it was sent to**; it can't verify another
  account or an address changed afterwards. Consumption is atomic (`findOneAndUpdate` on
  `consumedAt: null`), so it works once.
- Idempotent: re-opening a used link for an already-verified address returns
  `{ alreadyVerified: true }`.
- `POST /auth/resend-verification` invalidates older tokens, is throttled to one per minute
  per account, and returns the same `202` for any email.
- Sign-in requires a verified email (`403 EMAIL_NOT_VERIFIED`, shown only after a correct
  password).

### Login (`POST /auth/login`)

- Unknown email and wrong password give the same `401 INVALID_CREDENTIALS` (a dummy Argon2
  verification keeps timing equal).
- Brute force: per IP+email rate limit (10 / 15 min) **and** account lockout after 5 wrong
  passwords (15 min, `429 ACCOUNT_TEMPORARILY_LOCKED`, audited).
- Account status (`ACCOUNT_DISABLED`) and verification are checked after the password.
- Success creates a session, sets the refresh cookie and returns
  `{ accessToken, expiresIn, user }`.

### Refresh (`POST /auth/refresh`) and rotation

- Reads the refresh cookie, finds the session by token hash, and **rotates**: the session gets
  a new token hash; the old hash moves to `previousTokenHashes` (last 10 kept).
- Rotation is a conditional update on the presented hash, so two simultaneous refreshes can't
  both win.
- **Reuse detection:** presenting a rotated-out token
  - within 15 s of the last rotation (two tabs refreshing at once): `401 REFRESH_TOKEN_ROTATED`,
    nothing revoked; the client retries once with the cookie the browser now holds;
  - later: the token leaked. The whole session (token family) is revoked
    (`revokedReason: refresh_token_reuse`), a security event `auth.refresh_token_reuse_detected`
    is audited and logged, and the caller gets `401 REFRESH_TOKEN_REUSED`. The legitimate
    holder must sign in again.
- Rotation never extends the session's absolute `expiresAt`.
- Revoked/expired/unknown tokens fail with `401` and the cookie is cleared.

### Logout

- `POST /auth/logout` (cookie; CSRF-protected) revokes the current session and clears the
  cookie. Idempotent.
- `POST /auth/logout-all` (bearer) revokes every session of the user.
- `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `DELETE /auth/sessions` (all others):
  list and revoke the caller's own sessions only (another user's ID → `404`).

### Password reset

- `POST /auth/forgot-password`: same `202` for any email; for an active account, issues a
  30-minute single-use token (older ones invalidated; throttled) and emails
  `/reset-password#token=…`.
- `POST /auth/reset-password`: in one transaction consumes the token, sets the new Argon2id
  hash, clears lockout, marks the email verified (the link proved ownership) and **revokes
  all sessions**; then sends a "password was reset" security notice.

### Google Login (`POST /auth/google`)

1. The client renders the Google Identity Services button and receives a Google **ID token**
   (`credential`).
2. The API verifies it with `google-auth-library` (`OAuth2Client.verifyIdToken`): signature
   against Google's rotating keys, `aud` = `GOOGLE_CLIENT_ID`, `iss` =
   `accounts.google.com`, expiry. Identity data sent by the browser is never trusted.
3. The Google email must be verified (`403 GOOGLE_EMAIL_NOT_VERIFIED`).
4. Account resolution:
   - account linked to this Google `sub` → sign in;
   - same email, **verified** Eventra account → link Google (no duplicate account);
   - same email, **unverified** account → whoever created it never proved the address; link
     Google, mark verified, **remove the unproven password and revoke its sessions**
     (prevents pre-registration account takeover; audited);
   - email linked to a _different_ Google account → `409 GOOGLE_ACCOUNT_MISMATCH`;
   - otherwise create a verified, password-less account.
5. A normal Eventra session is created (same cookie + access token as password login).

## Access tokens and authentication middleware

- Claims: `sub` (user), `sid` (session), `jti`, `iss=eventra-api`, `aud=eventra-web`, `iat`,
  `exp`, `typ=access`. HS256 only (`alg: none` and other keys are rejected).
- No roles or permissions inside the token: authorization data is always read fresh.
- `authenticate` middleware (`Authorization: Bearer …`) verifies the JWT, then checks the
  **session is still active** and the **account is active** on every request, so revocation and
  suspension apply immediately. It sets `req.auth = { userId, sessionId, email, platformRole }`.
  It does **no** authorization; role/organization checks are separate middleware.
- Error codes: `UNAUTHENTICATED`, `ACCESS_TOKEN_EXPIRED` (client refreshes and retries),
  `INVALID_ACCESS_TOKEN`, `SESSION_REVOKED`, `SESSION_EXPIRED`, `ACCOUNT_DISABLED`.

## Cookies and CSRF

Refresh cookie `eventra_rt`: `HttpOnly`, `Secure` in production (and whenever
`SameSite=None`), `SameSite=Strict` by default, `Path=/api/v1/auth` (sent only to auth
endpoints), optional `Domain` (`COOKIE_DOMAIN`), `Max-Age` = session lifetime.

Only `/auth/refresh` and `/auth/logout` authenticate with the cookie. They require:

1. `Origin` (or `Referer`) equal to `CLIENT_URL`, and
2. `X-Requested-With: XMLHttpRequest`, a custom header that browsers only send
   cross-origin after a CORS preflight, which only `CLIENT_URL` passes.

Failing either → `403 CSRF_REJECTED`. Plus `SameSite=Strict` and the CORS allow-list: three
independent layers. All other authenticated endpoints use the bearer token, which browsers
never attach automatically.

**Deployment:** keep client and API on the same site (e.g. `app.example.com` +
`api.example.com`) so `SameSite=Strict` works. Different registrable domains need
`REFRESH_COOKIE_SAMESITE=none` (Secure, HTTPS only) and are affected by browsers'
third-party-cookie restrictions; avoid that setup.

## Client behaviour

- `useAuthStore` (Zustand, **not persisted**) holds `status`, `user`, `accessToken`.
- On page load, `restoreSession()` calls `/auth/refresh` once; success → authenticated,
  failure → anonymous. Guards show a loader until this settles.
- The API client adds the bearer token; on `401 ACCESS_TOKEN_EXPIRED | UNAUTHENTICATED` it
  refreshes **once for all concurrent requests** (single-flight) and retries them.
- Refresh failure → session ended: store cleared, query cache cleared, guards redirect to
  `/login` with a "Your session ended" notice and `?next=` (only same-app paths are honoured).
- Logout clears local state and the query cache even if the API is unreachable.
- Route guards (`RequireAuth`, `RequireGuest`, `RequirePlatformAdmin`) are UX only.

## Email delivery (Resend)

- `EmailService` → `EmailDispatcher`:
  - `queue` (default, needs Redis): BullMQ queue `email`; the worker process
    (`src/worker.ts`, `pnpm --filter @eventra/server dev:worker` / `start:worker`) sends with 6
    attempts and exponential backoff from 10 s. The job ID is the email's idempotency key, so
    the same logical email is never queued twice, and Resend's idempotency key prevents
    duplicates when a send succeeded but the acknowledgement was lost.
  - `direct`: sends in-process (used automatically when Redis is unavailable).
- Delivery failures are logged and **never** undo a committed operation; users can request
  a new link (resend verification / forgot password).
- Transports: Resend (when `RESEND_API_KEY` is set; required in production), a local
  **outbox** in development (`server/.dev-mailbox/*.html`, git-ignored; open the file to
  follow links), memory in tests.
- Templates (HTML + plain text, all user values escaped): verify email, account exists,
  password reset, security notice.

**Resend setup:** create an API key, verify a sending domain, then set `RESEND_API_KEY` and
`EMAIL_FROM="Eventra <no-reply@mail.your-domain>"`.

**Google setup:** Google Cloud Console → APIs & Services → Credentials → OAuth client ID
(Web application). Authorized JavaScript origins: the client origins (e.g.
`http://localhost:5173`, `https://app.your-domain`). Set the same ID as `GOOGLE_CLIENT_ID`
(server) and `VITE_GOOGLE_CLIENT_ID` (client). No client secret is needed for ID-token
sign-in.

## Endpoints (`/api/v1/auth`)

| Method | Path                   | Auth          | Purpose                                 |
| ------ | ---------------------- | ------------- | --------------------------------------- |
| GET    | `/config`              | –             | `{ googleEnabled }`                     |
| POST   | `/register`            | –             | Create account (always `202`)           |
| POST   | `/verify-email`        | –             | Verify with `{ token }`                 |
| POST   | `/resend-verification` | –             | `{ email }` (always `202`)              |
| POST   | `/login`               | –             | `{ email, password }` → session         |
| POST   | `/google`              | –             | `{ credential }` → session              |
| POST   | `/refresh`             | cookie + CSRF | Rotate refresh token → new access token |
| POST   | `/logout`              | cookie + CSRF | Revoke current session                  |
| POST   | `/forgot-password`     | –             | `{ email }` (always `202`)              |
| POST   | `/reset-password`      | –             | `{ token, password, confirmPassword }`  |
| GET    | `/me`                  | bearer        | Current user                            |
| POST   | `/logout-all`          | bearer        | Revoke every session                    |
| GET    | `/sessions`            | bearer        | Active sessions (current flagged)       |
| DELETE | `/sessions/:sessionId` | bearer        | Revoke one own session                  |
| DELETE | `/sessions`            | bearer        | Revoke all other sessions               |

Rate limits (per IP, plus email where noted): login/google 10 per 15 min (IP+email),
resend/forgot 5 per hour (IP+email), register 10 per hour, verify/reset 30 per 15 min,
refresh 120 per 15 min. In-memory per instance (see server README).

## Data model and indexes

| Collection           | Key fields                                                                                                                                                         | Indexes                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `users`              | name, email, emailVerifiedAt, passwordHash (hidden), googleId (hidden), status, platformRole, security.{failedLoginCount, lockedUntil, passwordChangedAt} (hidden) | `email_unique`, `google_id_unique` (partial)                                                                                 |
| `sessions`           | userId, refreshTokenHash, previousTokenHashes, authMethod, expiresAt, lastRotatedAt, lastUsedAt, revokedAt, revokedReason, masked IP, device summary               | `refresh_token_hash_unique`, `previous_token_hashes`, `user_active_sessions`, `expires_at_ttl` (cleanup 7 days after expiry) |
| `verificationtokens` | userId, purpose, tokenHash, email, expiresAt, consumedAt                                                                                                           | `token_hash_unique`, `user_purpose`, `expires_at_ttl` (cleanup 1 day after expiry)                                           |
| `auditlogs`          | action, actorUserId, organizationId, target, metadata, masked IP, requestId                                                                                        | `actor_recent`, `organization_recent`, `action_recent`                                                                       |

TTL indexes only clean up; expiry, single use and revocation are enforced in code. Session
metadata is display-safe: IPs are truncated (IPv4 /24, IPv6 /48) and user agents reduced to
browser/OS/device type.

## Audited security events

`auth.register`, `auth.email_verified`, `auth.login`, `auth.login_failed`,
`auth.account_locked`, `auth.logout`, `auth.logout_all`,
`auth.refresh_token_reuse_detected`, `auth.password_reset_requested`, `auth.password_reset`,
`auth.google_linked`, `auth.google_linked_credentials_reset`.
