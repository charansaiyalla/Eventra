# Environment variable reference

Server variables live in `server/.env` locally and in the host's secret store in
staging/production (Render). Client variables are **public** (bundled into the
JavaScript) and set in Vercel. Validation: `server/src/config/env.ts` — in
production the API refuses to start, listing the variable names (never values),
when a required variable is missing or invalid.

Legend: **P** required in production · S secret (never commit, never log) · — optional.

## Server

| Variable                                                                                       |  Prod   | Default (dev)                | Purpose                                                                                         |
| ---------------------------------------------------------------------------------------------- | :-----: | ---------------------------- | ----------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                                                     |  **P**  | `development`                | `development` \| `test` \| `production`                                                         |
| `PORT`                                                                                         |         | `4000`                       | HTTP port (Render injects `PORT`)                                                               |
| `CLIENT_URL`                                                                                   |  **P**  | `http://localhost:5173`      | Web origin: CORS allowlist, links in emails                                                     |
| `LOG_LEVEL`                                                                                    |         | by env                       | pino level (`info` in production)                                                               |
| `TRUST_PROXY`                                                                                  |         | `0`                          | Proxy hops; `1` behind Render/most load balancers                                               |
| `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`                                                       |         | 60 s / 300                   | Global rate limit per client                                                                    |
| `SHUTDOWN_TIMEOUT_MS`                                                                          |         | `10000`                      | Graceful shutdown budget                                                                        |
| `MONGODB_URI`                                                                                  | **P** S | local replica set            | Atlas `mongodb+srv://` URI (TLS)                                                                |
| `DATABASE_NAME`                                                                                |         | `eventra`                    | Database name                                                                                   |
| `MONGODB_MAX_POOL_SIZE`                                                                        |         | `20`                         | Connection pool per process                                                                     |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS`, `MONGODB_CONNECT_TIMEOUT_MS`, `MONGODB_STARTUP_RETRIES` |         | 5 s / 10 s / 5               | Connection behaviour                                                                            |
| `REDIS_URL`                                                                                    | **P** S | `redis://127.0.0.1:6379`     | Upstash/managed Redis (`rediss://` TLS)                                                         |
| `REDIS_REQUIRED`                                                                               |         | `true`                       | API refuses to be ready without Redis                                                           |
| `REDIS_CONNECT_TIMEOUT_MS`, `REDIS_MAX_RECONNECT_ATTEMPTS`                                     |         | 5 s / 20                     |                                                                                                 |
| `JWT_ACCESS_SECRET`                                                                            | **P** S | generated per process        | Access-token HMAC key (≥ 32 chars)                                                              |
| `JWT_REFRESH_SECRET`                                                                           | **P** S | generated per process        | Token-hash pepper; must differ from the access secret                                           |
| `ACCESS_TOKEN_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS`                                           |         | 900 / 30                     | Session lifetimes                                                                               |
| `REFRESH_COOKIE_SAMESITE`                                                                      |         | `strict`                     | `strict` when web and API share a site (app.example.com + api.example.com)                      |
| `COOKIE_DOMAIN`                                                                                |         | —                            | Usually unset (cookie scoped to the API host)                                                   |
| `TICKET_QR_SECRET`                                                                             | **P** S | derived (dev)                | QR credential HMAC key. **Never rotate casually**: all tickets stop scanning                    |
| `RESEND_API_KEY`                                                                               | **P** S | — (dev mailbox files)        | Resend                                                                                          |
| `EMAIL_FROM`                                                                                   |  **P**  | —                            | Sender on a Resend-verified domain                                                              |
| `EMAIL_DELIVERY`                                                                               |         | `queue`                      | `queue` (BullMQ worker) or `direct`                                                             |
| `GOOGLE_CLIENT_ID`                                                                             |         | —                            | Enables Google sign-in                                                                          |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`                                                       |    S    | —                            | Payments enabled only when both are set. `rzp_test_` in staging, `rzp_live_` only in production |
| `RAZORPAY_WEBHOOK_SECRET`                                                                      |    S    | —                            | Webhook signature secret (per environment)                                                      |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`                         |    S    | —                            | Image uploads                                                                                   |
| `RESERVATION_TTL_MINUTES`                                                                      |         | `10`                         | Ticket hold time                                                                                |
| `BOOKING_TAX_BPS`, `PLATFORM_FEE_BPS`                                                          |         | `0` / unset                  | Tax at checkout; fee reporting only                                                             |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL`, `AI_TIMEOUT_MS`                        | S (key) | `none`, —, `claude-opus-5-5` | See `ai.md`                                                                                     |
| `AI_USER_DAILY_LIMIT`, `AI_ORG_DAILY_LIMIT`, `AI_INPUT_USD_PER_MTOK`, `AI_OUTPUT_USD_PER_MTOK` |         | 40 / 300 / 4 / 20            | AI limits and cost estimates                                                                    |
| `SUPPORT_EMAIL`                                                                                |         | —                            | Shown by the support assistant on escalation                                                    |
| `WORKER_HEALTH_PORT`                                                                           |         | unset                        | Worker only: private `/health` endpoint                                                         |

Test-only (never in deployed environments): `TEST_MONGODB_URI`, `TEST_REDIS_URL`,
`E2E_MONGODB_URI`, `E2E_API_PORT`, `E2E_CLIENT_URL`, `PERF_MONGODB_URI`,
`PERF_DURATION`, `PERF_CONNECTIONS`.

## Client (public, Vercel)

| Variable                | Purpose                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------ |
| `VITE_API_BASE_URL`     | e.g. `https://api.eventra.example/api/v1`                                                                    |
| `VITE_GOOGLE_CLIENT_ID` | Public Google client id (optional)                                                                           |
| `VITE_SITE_URL`         | Canonical web origin for SEO tags (optional, e.g. `https://eventra.example`; defaults to the current origin) |

Never put a secret in a `VITE_*` variable: everything is shipped to browsers.

## Per environment

|          | Local                      | Test (CI)           | Staging                             | Production                 |
| -------- | -------------------------- | ------------------- | ----------------------------------- | -------------------------- |
| Database | docker compose RS `:27018` | throwaway container | Atlas (separate cluster or project) | Atlas production cluster   |
| Redis    | docker compose             | service container   | Upstash (separate db)               | Upstash production db      |
| Payments | none or `rzp_test_`        | `FakeRazorpay`      | `rzp_test_` + test webhook          | `rzp_live_` after sign-off |
| Email    | dev mailbox files          | memory              | Resend (test domain/recipients)     | Resend verified domain     |
| AI       | none or dev key            | fake provider       | optional                            | optional                   |
