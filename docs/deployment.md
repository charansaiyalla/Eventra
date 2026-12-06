# Production deployment (Module 27)

> **Status:** prepared, **not deployed**. No hosting accounts or production
> credentials were available, so nothing is live. Every step below that needs an
> account is marked ⏳ (manual). Do not treat Eventra as live until the smoke
> tests at the end pass against real URLs.

## Architecture

```mermaid
flowchart LR
  U[Browser] -->|HTTPS| V[Vercel: static web client]
  U -->|HTTPS api.*| A[Render web: eventra-api]
  A --> M[(MongoDB Atlas replica set)]
  A --> R[(Upstash Redis)]
  W[Render worker: eventra-worker] --> M
  W --> R
  A -->|webhooks in| RZ[Razorpay]
  A --> RS[Resend]
  W --> RS
  U -->|signed uploads| C[Cloudinary]
  A --> C
  A -.optional.-> AI[Anthropic API]
```

| Service                                    | Why                                                                                                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Vercel (web)                               | Static SPA build, global CDN, immutable asset caching, SPA fallback (`vercel.json`)                                                                                      |
| Render web service (API)                   | Runs the Docker image, health checks on `/api/v1/ready`, pre-deploy hook for indexes/migrations, zero-downtime deploys                                                   |
| Render background worker                   | Same image, `node dist/worker.js`: BullMQ email delivery, reservation expiry, maintenance sweeps (outbox, payment/refund reconciliation, ticket issuance, subscriptions) |
| MongoDB Atlas                              | Managed replica set (transactions), backups, PITR on dedicated tiers, monitoring                                                                                         |
| Upstash Redis                              | Managed Redis with TLS; BullMQ queues                                                                                                                                    |
| Cloudinary / Resend / Razorpay / Anthropic | Images, email, payments, optional AI                                                                                                                                     |
| GitHub Actions                             | CI (`ci.yml`) and gated deploys (`deploy.yml`)                                                                                                                           |

Kubernetes is intentionally not used: two processes plus managed state services.

## Container image

`Dockerfile` (repo root): multi-stage — installs only the server's dependency
graph, compiles `shared` + `server`, then `pnpm deploy --prod` produces a pruned
production bundle (~105 MB `node_modules`); the runtime stage is
`node:22-bookworm-slim`, runs as the non-root `node` user, has a `HEALTHCHECK`, and
starts `node` directly as PID 1 so `SIGTERM` triggers graceful shutdown (API: stop
accepting, drain, close Mongo/Redis; worker: finish active jobs). No secrets are in
the image; `.dockerignore` excludes `.env*` files.

Verified locally without Docker (Docker is unavailable on the development
machine): the `pnpm deploy --prod` bundle starts with `NODE_ENV=production`,
refuses to start with missing variables (names only), refuses to start without
indexes, then after `db-indexes apply` serves `/health` and `/ready`, sends HSTS,
CSP, `X-Frame-Options: DENY`, `nosniff`, allows CORS only for `CLIENT_URL`, hides
demo routes, and logs no secret values. **The image build itself runs in CI
(`docker` job); it has not been built on this machine.**

`docker-compose.yml` stays a local development tool (MongoDB replica set + Redis on
127.0.0.1). `docker compose --profile app up --build` additionally runs the API and
worker from the production image against those services.

## Environment

See `environment.md`. Production startup validation fails safely on missing
`MONGODB_URI`, `REDIS_URL`, JWT secrets, `TICKET_QR_SECRET`, `RESEND_API_KEY`,
`EMAIL_FROM`.

## CI/CD

- `ci.yml` (PRs and `main`): frozen install → format → lint → typecheck → unit tests
  → build → `pnpm audit --prod --audit-level=high`; DB + infrastructure integration
  with coverage gates (MongoDB replica set container + Redis service); Playwright
  E2E; Docker image build (no push).
- `deploy.yml`: runs only after CI succeeds on `main` (or manually), in the protected
  `production` GitHub environment (⏳ add required reviewers). Triggers Render
  deploy hooks for API and worker, waits for `/api/v1/ready`, then builds and
  deploys the web client with the Vercel CLI and smoke-tests it. Secrets:
  `RENDER_DEPLOY_HOOK_API`, `RENDER_DEPLOY_HOOK_WORKER`, `VERCEL_TOKEN`,
  `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`; variables: `API_URL`, `WEB_URL`.
- Rollback: Render → service → Events → "Rollback" to the previous deploy (API and
  worker separately); Vercel → Deployments → "Promote to production" on the previous
  deployment. Schema steps are forward-only and backward compatible, so rolling the
  code back doesn't require a database rollback.

## MongoDB Atlas (⏳)

1. Create a dedicated project and an M10+ cluster (backups + PITR; M0/M2 have no PITR)
   in the region closest to the Render region.
2. Database user `eventra-app` with `readWrite` on the `eventra` database only; a
   separate `eventra-ops` user for index/migration runs if you want to split privileges.
3. Network access: Render outbound IPs (or Atlas private endpoints / peering on paid
   plans). Avoid `0.0.0.0/0`; if unavoidable during setup, remove it afterwards.
4. Connection string `mongodb+srv://…` (TLS by default) → `MONGODB_URI`; pool size per
   process `MONGODB_MAX_POOL_SIZE` (default 20; API + worker = 2 processes).
5. Indexes: `node dist/scripts/db-indexes.js apply` (pre-deploy). The API never creates
   indexes itself in production; it refuses to start if any are missing.
6. Migrations: `node dist/scripts/db-migrate.js apply` (pre-deploy): versioned,
   forward-only, idempotent, logged in `schema_migrations`, with a lock.
7. Enable Atlas alerts: replication lag, connections > 80 %, disk > 80 %, failed backups.

## Redis (Upstash) (⏳)

- Create a Redis database (TLS, `rediss://` URL) → `REDIS_URL`. BullMQ needs a
  standard Redis protocol endpoint (not the REST API) with `maxmemory-policy noeviction`.
- Queues: `email`, `maintenance` (repeatable sweeps), `reservation-expiry`.
- Recovery assumptions: Redis is not the source of truth. If Redis data is lost,
  repeatable maintenance jobs are re-scheduled on worker start, and every
  time-based job has a sweep in MongoDB (reservation expiry, outbox dispatch,
  payment/refund reconciliation, ticket issuance), so state converges.
- Run one worker instance; jobs are idempotent, but multiplying schedulers needs review.

## Domains and HTTPS (⏳ — take DNS values from the providers, don't guess)

- `eventra.example` / `www` → Vercel (add domain in Vercel; create the records it shows).
- `api.eventra.example` → Render (add custom domain; create the CNAME it shows).
- HTTPS: automatic certificates on both.
- Set `CLIENT_URL=https://eventra.example`; `VITE_API_BASE_URL=https://api.eventra.example/api/v1`;
  `VITE_SITE_URL=https://eventra.example` (canonical URLs).
- SEO: the build writes `robots.txt` with `Sitemap: <VITE_API_BASE_URL>/seo/sitemap.xml`
  (only for an https API URL). Submit that sitemap in Google Search Console ⏳; the
  sitemap lists `CLIENT_URL` pages.
- Cookies: refresh cookie is host-only on the API host, `Secure`, `SameSite=Strict`
  (same site: `eventra.example` + `api.eventra.example`).
- Google OAuth: authorized JavaScript origin `https://eventra.example`.
- Resend: verify the sending domain (SPF/DKIM records from Resend).
- Razorpay webhook: `https://api.eventra.example/api/v1/payments/webhooks/razorpay`.

## Observability

- Structured JSON logs (pino) with `requestId` on every request (`X-Request-Id` is
  returned to clients and accepted from proxies), response time, sensitive fields
  redacted. Background jobs log job names, attempts and errors.
- Health: `/api/v1/health` (liveness), `/api/v1/ready` (MongoDB + Redis); worker
  `WORKER_HEALTH_PORT` `/health` when the host needs a probe.
- Where to look: Render log streams (or a log drain to Better Stack/Datadog/Grafana
  Loki) ⏳. No third-party error tracker is integrated; add one through a log drain
  or an SDK if required.
- Alerts to configure ⏳ (log-based or uptime):
  - `/api/v1/ready` non-200 for 2 minutes (uptime monitor).
  - Log `level >= 50` (error/fatal) rate spikes.
  - Messages: `Maintenance task failed`, `Email worker error`, `Reservation worker
error`, `outbox message failed`, `payment reconciliation`, `refund` errors.
  - Super admin dashboard queues: payment exceptions and failed outbox jobs > 0.
- Correlation: request ids link API logs; background work is correlated by booking /
  payment / refund ids in log fields (outbox messages don't carry the originating
  request id — known limitation).

## Backups and recovery (⏳ — not tested here)

- Atlas Cloud Backup: snapshots every 6 h, retain 7 daily / 4 weekly / 12 monthly;
  continuous backup (PITR) 7 days on M10+.
- Restore procedure: restore a snapshot/PITR into a **new** cluster, run
  `db-indexes status`, point a staging API at it and smoke-test, then switch
  `MONGODB_URI` in Render and redeploy. Document the RPO/RTO you accept.
- **A restore has not been tested** (no Atlas project available). Perform one restore
  drill before launch and record the date and timings here.
- Secrets: keep an encrypted copy of production secrets in the team password manager;
  rotating `TICKET_QR_SECRET` invalidates every issued ticket QR.
- Cloudinary assets are stored by Cloudinary (enable backup in Cloudinary if required).
- Redis: no backup needed (see above).

## Razorpay production readiness (⏳)

1. Separate test (`rzp_test_`) and live (`rzp_live_`) keys; live keys only in the
   production Render environment.
2. Create the production webhook (events: `payment.captured`, `payment.failed`,
   `payment.authorized`, `refund.processed`, `refund.failed`) with a new secret →
   `RAZORPAY_WEBHOOK_SECRET`.
3. In staging with test keys: book → pay (test card) → verify confirmation, tickets,
   webhook received (200), refund request → approve → `refund.processed` webhook →
   booking `refunded`. Then check Payments/Refunds in Super Admin oversight.
4. Live mode is **not** enabled automatically: switch keys only after the finance
   owner approves, then make one low-value real purchase and refund and reconcile it
   in the Razorpay dashboard.

## Deployment steps (first time)

1. ⏳ Create Atlas cluster, Upstash Redis, Resend domain, Cloudinary account, Razorpay
   test keys (and Anthropic key if AI is wanted).
2. ⏳ Render: New → Blueprint → this repo (`render.yaml`); fill all `sync: false`
   variables; copy the deploy hook URLs into GitHub secrets.
3. ⏳ Vercel: import the repo (root directory = repo root; `vercel.json` sets the
   build), set `VITE_API_BASE_URL` (+ `VITE_GOOGLE_CLIENT_ID`), add the domain; copy
   token/org/project ids into GitHub secrets.
4. ⏳ GitHub: create the `production` environment with reviewers; add secrets/vars.
5. Merge to `main` → CI → Deploy. Then promote your first super admin:
   `db.users.updateOne({ email: "you@…" }, { $set: { platformRole: "super_admin" } })`.
6. Smoke tests: `GET /api/v1/ready` = 200; open the web app, sign up, verify email,
   create an organization and event, buy a free ticket, check in its QR; run the
   Razorpay staging procedure above.
