# Security audit (Module 26)

Audit date: 2026-12-06. Scope: Modules 01–25 (server, client, shared), dependencies,
git history, client bundle. Method: code review of every module's auth/ownership
paths, automated tests (unit, DB integration, concurrency, E2E), dependency audit,
secret scans. Severity: Critical / High / Medium / Low.

## Findings fixed in this module

| ID  | Severity         | Finding                                                                                                                                                                                              | Fix                                                                                                                                          | Evidence                                                |
| --- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| F1  | **High**         | A customer who requested cancellation (refund that returns tickets to sale) could still be **admitted** while the refund was pending, then receive the refund.                                       | Check-in rejects (`cancelled`) while an open refund with `releaseInventory` exists for the booking; admits again if the request is declined. | `tests/db/hardening.test.ts` › cancellation in progress |
| F2  | Medium           | Log redaction did not list QR credentials, payment signatures or provider secrets. Request bodies are not logged, so no leak was found, but any object passed to the logger could have carried them. | Added `credential`, `*.credentialNonce`, `*.credentialHash`, `*.razorpay_signature`, `*.signature`, `*.keySecret`, `*.webhookSecret`.        | `tests/unit/log-redaction.test.ts`                      |
| F3  | Low              | Mongoose 9 deprecation (`new: true`) logged a warning on every `findOneAndUpdate` — log noise that can hide real warnings in production.                                                             | Replaced with `returnDocument: 'after'` everywhere.                                                                                          | warnings gone in perf/E2E runs                          |
| F4  | Low (test infra) | E2E configuration could attach to another application already listening on a shared port.                                                                                                            | Dedicated ports 4199/5199, `reuseExistingServer: false`.                                                                                     | `e2e/playwright.config.ts`                              |
| F5  | Low (test infra) | Client tests flaked under full parallel load (1–3 s async waits).                                                                                                                                    | `asyncUtilTimeout` 8 s in `client/src/test/setup.ts`.                                                                                        | 3 consecutive green `pnpm check` runs                   |

Fixed earlier during Modules 20–25 (re-verified here): outbox duplicate-key inside
transactions aborting them (Module 20); super-admin role re-read from the database
on every request (Module 24 test); audit log immutability (Module 24); CSV formula
injection (Module 22); AI prompt-injection isolation (Module 25).

## Review checklist and status

### Authentication

- Passwords: Argon2id (`@node-rs/argon2`), hashing before lookup (equal timing for unknown emails). ✅
- Access tokens: 15-minute JWT, audience/issuer checked; refresh tokens: HTTP-only cookie, rotation with reuse detection (family revoked), stored as HMAC hashes. ✅ (`tests/db/auth.test.ts`)
- Session revocation: logout / logout-all / password change / admin suspension (`revokeAll`). ✅
- Password reset & email verification tokens: single use, HMAC-hashed, expiring. ✅
- Google sign-in: ID token verified with `google-auth-library` (audience = configured client id). ✅
- Account suspension: `authenticate` reloads status per request → 403 `ACCOUNT_DISABLED`; sessions revoked. ✅

### Authorization

- RBAC: granular permissions, custom roles can't exceed the assigner's permissions; organization routes re-authorize membership for the URL's organization. ✅
- Tenant isolation & IDOR: every per-user/per-org resource returns 404 to outsiders. ✅ (`hardening.test.ts` IDOR sweep, per-module tests)
- Financial permissions: `finance.read`, `refund.manage`; payment details hidden without them. ✅
- Super admin: DB-checked role, last-admin and self-action protection, audit trail. ✅
- Mass assignment: strict Zod schemas reject unknown fields (e.g. `platformRole`). ✅

### API

- Validation: Zod on params/query/body for every route. ✅
- Rate limiting: global + per-route (auth, reservations, refunds, scans 240/min, exports, AI). ✅
- CORS: exact configured origin; credentials only for it. ✅
- Security headers: Helmet on the API. ✅ (SPA headers are set by the host — see Module 27 deployment docs.)
- CSRF: refresh cookie `SameSite=Strict` (configurable) + Origin and `X-Requested-With` checks on cookie endpoints; all other APIs use bearer tokens. ✅
- Body limit 100 kB; production errors hide internals. ✅
- SSRF: no endpoint fetches user-supplied URLs (Cloudinary is addressed by validated public id; AI base URL is env-only). ✅
- Uploads: signed direct uploads to Cloudinary, folder/size/format verified server-side before attaching. ✅

### Payments

- Checkout signature (HMAC) verified server-side; provider status fetched; never trusts the browser callback. ✅
- Webhooks: raw-body HMAC, event de-duplication, out-of-order safety. ✅
- Amount/currency checked against the order; mismatches → refund + review. ✅
- Idempotency: one order per booking, unique provider ids, outbox de-duplication; reconciliation for timeouts. ✅
- Refunds: balance reservation never exceeds captured amount; one open refund per booking. ✅

### QR tickets

- 256-bit random nonce → HMAC credential, only SHA-256 hash stored and looked up; raw credential never stored or logged. ✅
- Enumeration: 2^256 space + rate limit; cross-organization lookups return `invalid`. ✅
- Atomic check-in (single conditional update); status validated; pending cancellation now blocked (F1). ✅

### Data

- No secrets in git history (scan of all commits for Resend, Google, Anthropic, Razorpay live, AWS and private-key patterns: only documentation text matched). ✅
- No secrets in the client bundle (scan of `client/dist` for server variable names and key prefixes). ✅
- Logs: redaction list (F2); request bodies not logged. ✅
- Exports: permission-gated, formula-safe CSV, rate limited. ✅
- AI: no prompts stored; no personal data in organizer AI requests. ✅

## Dependency audit

`pnpm audit` (all workspaces, prod and dev): **No known vulnerabilities found** (2026-12-06).
Run `pnpm audit:deps` before every release; CI runs it (Module 27).

## Open items (accepted with mitigation)

| ID  | Severity | Item                                                                                                                                                      | Mitigation / plan                                                                                                                          |
| --- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| O1  | Medium   | Hot-document contention: 20 concurrent reservations of the **same** ticket type → p97.5 ≈ 2.6 s (transaction retries); all succeeded, inventory exact.    | Correctness preserved. Acceptable for initial launch volumes; for flash sales consider queue-based admission. See `performance-report.md`. |
| O2  | Medium   | Organizer / super-admin dashboards ≈ 400 ms p50 at 20 concurrent users (aggregations).                                                                    | Module 28 optimisation; dashboards are not on the purchase path.                                                                           |
| O3  | Low      | Marketing unsubscribe tokens don't expire.                                                                                                                | Scoped to one user + organization and can only unsubscribe; required for one-click links in old emails.                                    |
| O4  | Low      | Maintenance guard fails open when MongoDB is disconnected.                                                                                                | Writes fail anyway without the database; avoids hanging requests.                                                                          |
| O5  | Low      | Redis/BullMQ infrastructure tests can't run on this workstation (Docker unavailable).                                                                     | Run in CI with service containers (Module 27); in-process maintenance fallback is covered by DB tests.                                     |
| O6  | Low      | AI refusals have no automatic model fallback.                                                                                                             | Users see a clear "try rephrasing"; feature is optional.                                                                                   |
| O7  | Info     | Live Razorpay, Resend, Cloudinary, Google and Anthropic credentials were not available; integrations are verified with official SDK/HTTP stubs and fakes. | Manual verification procedure in Module 27 docs before enabling live payments.                                                             |

No unresolved Critical or High findings.
