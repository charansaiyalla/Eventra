# Test strategy and execution

## Layers

| Layer                            | Where                                           | Needs                                    | Command                                          |
| -------------------------------- | ----------------------------------------------- | ---------------------------------------- | ------------------------------------------------ |
| Unit + HTTP integration (server) | `server/tests/unit`, `server/tests/integration` | nothing                                  | `pnpm --filter @eventra/server test:unit`        |
| Feature/DB integration (server)  | `server/tests/db`                               | MongoDB replica set                      | `pnpm --filter @eventra/server test:integration` |
| Infrastructure (Redis/BullMQ)    | `server/tests/infrastructure`                   | MongoDB + Redis (`pnpm infra:up`)        | `pnpm test:infra`                                |
| Client components/routes         | `client/src/**/*.test.tsx`                      | nothing (jsdom)                          | `pnpm --filter @eventra/client test`             |
| End-to-end (browser)             | `e2e/specs`                                     | MongoDB replica set, Playwright Chromium | `pnpm test:e2e`                                  |
| Load / performance               | `server/tests/perf/load.ts`                     | MongoDB replica set                      | `pnpm --filter @eventra/server perf`             |
| Coverage                         | server app+db, client                           | as above                                 | `pnpm test:coverage`                             |
| Dependencies                     | all workspaces                                  | network                                  | `pnpm audit:deps`                                |
| Everything static + unit + build | —                                               | —                                        | `pnpm check`                                     |

DB tests use `TEST_MONGODB_URI` (default `mongodb://127.0.0.1:27018/?replicaSet=rs0`,
the docker compose replica set) and create/drop one database per file
(`eventra_test_<name>`). They never read `server/.env`. E2E uses `eventra_e2e`, the
load test `eventra_perf`; both are dropped and recreated. No test touches production
data or credentials: payments use `FakeRazorpay` (real signature algorithm, test
secret), email uses an in-memory transport, media a fake Cloudinary client, AI a
`FakeAiProvider` — and the real Anthropic SDK is exercised against a local stub HTTP
server.

## What is covered

- **Unit:** config/env validation, CSV safety, pricing, discovery query building, AI
  guard and provider error mapping, log redaction, error handling, validation, security
  middleware.
- **DB integration (25 files):** auth (registration, verification, login, refresh
  rotation/reuse, reset, Google), accounts, organizations, team invites, RBAC, categories,
  events lifecycle, media/venues, ticket types, marketplace/search and sitemap, wishlist,
  reservations, bookings/coupons, payments/webhooks/reconciliation, refunds, digital
  tickets, check-in, studio/finance, engagement (notifications, reviews, analytics,
  marketing, reports), super admin, AI, hardening, Phase 5 and Phase 6–7 acceptance.
- **Concurrency & financial invariants (real MongoDB, `Promise.all`):** final-ticket
  race, simultaneous multi-ticket holds, duplicate expiry jobs, worker-restart sweep,
  cancel/expire and confirm/expire races, duplicate checkout, coupon limit races,
  duplicate/out-of-order/invalid webhooks, amount mismatch, provider timeout, payment
  success followed by DB failure, payment after expiry, concurrent refund requests,
  refund over balance, failed and delayed refunds, duplicate ticket issuance, 12 parallel
  QR scans, scan/manual/revoke race, cross-event and cross-organization QR, refunded and
  cancelled ticket scans, concurrent campaign sends, concurrent reviews.
- **Accessibility/responsive (Playwright + axe-core):** `e2e/specs/4-accessibility.spec.ts`,
  17 pages at 375/768/1280/1920 px — see `accessibility.md`.
- **Query plans:** `server/tests/db/query-plans.test.ts` asserts the dashboard queries use indexes.
- **E2E (Playwright, Chromium):** customer (sign in → search → event → wishlist →
  reserve → coupon → test payment → booking → ticket → QR → PDF → refund status →
  notifications), organizer (dashboard → draft event → ticket type → publish blocked by
  readiness → performance → bookings → attendees → check-in incl. duplicate → finance →
  coupons → campaign draft), super admin (dashboard → user search → organization →
  suspend/restore event → payments/refunds oversight → plan → setting → audit log).
  Not automated in E2E: Cloudinary media upload and venue creation (browser uploads go
  straight to Cloudinary; covered by DB tests with a fake media client), Google sign-in,
  publishing a newly created event through every wizard step (publishing is covered in
  DB and E2E-readiness checks).

## Coverage gates

`vitest --coverage` (v8). Thresholds are a ratchet just under the measured baseline
and fail the run if coverage drops:

- Server (app + db together): statements 84 %, branches 71 %, functions 85 %, lines 87 %
  (baseline 85.9 / 73.2 / 87.1 / 88.8), with per-path floors: authorization middleware
  95 % lines, check-in 95 %, refunds 90 %, reservations / bookings / digital tickets / auth
  85 %, payments 80 %.
- Client: statements 60 %, branches 55 %, functions 50 %, lines 60 % (baseline 63.1 / 58.0 /
  52.9 / 63.3).

## Latest results (2026-12-06, after Module 28)

| Suite                                                                         | Result                                                                                              |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `pnpm check` (format, lint, typecheck, server app tests, client tests, build) | ✅ server 122, client 181                                                                           |
| `pnpm test:coverage` (server app + DB integration, client)                    | ✅ server 436 tests / 45 files, client 181 / 26 files; gates met                                    |
| Coverage                                                                      | server 85.9 / 73.1 / 87.2 / 88.8 %, client 63.8 / 58.6 / 53.3 / 64.0 % (stmts/branches/funcs/lines) |
| E2E (3 journeys + 4 accessibility/responsive suites)                          | ✅ 7 passed (~2.7 min)                                                                              |
| Accessibility (axe, WCAG 2.0–2.2 A/AA rules, 17 pages)                        | ✅ 0 violations after fixes (see `accessibility.md`)                                                |
| Dependency audit                                                              | ✅ no known vulnerabilities                                                                         |
| Load test                                                                     | ✅ 0 errors in all scenarios (see `performance-report.md`)                                          |
| Infrastructure (Redis) tests                                                  | ⚠️ not run locally (Docker unavailable); run in CI                                                  |

The E2E API (`server/tests/e2e/server.ts`) raises the global per-IP rate limit
because all browser traffic in the suite comes from one address; production
limits are unchanged and covered by unit/DB tests.

## Flaky-test policy

Fix, don't skip. Under full parallel load the client suite needed longer async waits
(`asyncUtilTimeout` 8 s); DB tests run files sequentially against one replica set.
