# Eventra

Event discovery, management and ticketing platform, organised as a pnpm monorepo
(modular monolith).

| Package           | Path      | Stack                                                                                                      |
| ----------------- | --------- | ---------------------------------------------------------------------------------------------------------- |
| `@eventra/client` | `client/` | React 19, TypeScript, Vite, Tailwind CSS 4, Radix UI, React Router, TanStack Query, Zustand, Axios, Motion |
| `@eventra/server` | `server/` | Node.js, Express 5, TypeScript, Mongoose (MongoDB), ioredis, BullMQ, Pino, Zod, Vitest                     |
| `@eventra/shared` | `shared/` | Framework-agnostic TypeScript types and constants used by both apps                                        |

Other top-level folders: `docs/` (project documentation), `infrastructure/` (deployment and
infra config), `.github/` (CI workflows).

- Backend architecture, middleware order, response/error conventions, logging policy:
  [server/README.md](server/README.md)
- MongoDB replica set, Redis, BullMQ, transactions, indexes, troubleshooting:
  [docs/infrastructure.md](docs/infrastructure.md)
- Frontend architecture, design system, components, routing, API client:
  [docs/frontend.md](docs/frontend.md)
- Authentication, sessions, tokens, cookies/CSRF, Google Login, email:
  [docs/authentication.md](docs/authentication.md)
- User profile, email/password change, sessions, account deletion:
  [docs/accounts.md](docs/accounts.md)
- Organizations (tenants), verification, settings, tenant isolation:
  [docs/organizations.md](docs/organizations.md)
- Roles, permissions matrix, team management, invitations:
  [docs/rbac.md](docs/rbac.md)
- Event categories, locations, discovery query primitives:
  [docs/catalog.md](docs/catalog.md)
- Events: model, lifecycle, publishing rules, organizer API and wizard:
  [docs/events.md](docs/events.md)
- Event images (Cloudinary setup), venues, maintenance jobs:
  [docs/media-venues.md](docs/media-venues.md)
- Ticket types, inventory invariants, sales rules:
  [docs/tickets.md](docs/tickets.md)
- Public marketplace, homepage feeds, development seed data:
  [docs/marketplace.md](docs/marketplace.md)
- Customer dashboard and wishlist:
  [docs/customers.md](docs/customers.md)
- Reservation engine, inventory holds, expiry jobs:
  [docs/reservations.md](docs/reservations.md)
- Bookings, checkout, coupons, money rules:
  [docs/bookings.md](docs/bookings.md)
- Razorpay payments, webhooks, reconciliation (and manual setup):
  [docs/payments.md](docs/payments.md)
- Refunds, cancellation policy, event cancellation workflow:
  [docs/refunds.md](docs/refunds.md)
- Digital tickets, QR credentials, PDF and ticket email:
  [docs/digital-tickets.md](docs/digital-tickets.md)
- QR check-in, scanner, attendee management:
  [docs/checkin.md](docs/checkin.md)
- Organizer Studio, bookings management, finance and CSV export:
  [docs/studio-finance.md](docs/studio-finance.md)
- Analytics, reviews, notifications, marketing campaigns and reports:
  [docs/engagement.md](docs/engagement.md)
- Super Admin: users, organizations, moderation, oversight, plans, settings, audit:
  [docs/super-admin.md](docs/super-admin.md)
- AI features (Claude), usage limits and safety:
  [docs/ai.md](docs/ai.md)
- Deployment (Vercel, Render, Atlas, Upstash, CI/CD, backups): [docs/deployment.md](docs/deployment.md)
  · environment variables: [docs/environment.md](docs/environment.md)
- Testing strategy, coverage, E2E and load tests: [docs/testing.md](docs/testing.md)
- Security audit: [docs/security-audit.md](docs/security-audit.md) · performance:
  [docs/performance-report.md](docs/performance-report.md) · readiness:
  [docs/production-readiness.md](docs/production-readiness.md)

## Prerequisites

- Node.js `>= 22.12`
- pnpm `10.x` (the exact version is pinned in `package.json` → `packageManager`)
- Docker Desktop / Docker Engine with Compose v2 (local MongoDB replica set + Redis)

## Getting started

```bash
pnpm install                         # also builds @eventra/shared (postinstall)
pnpm infra:up                        # MongoDB replica set (127.0.0.1:27018) + Redis (127.0.0.1:6379)
cp server/.env.example server/.env   # optional: development defaults point at the Compose services
cp client/.env.example client/.env   # optional
pnpm dev                             # API + email worker + web client
```

Without `RESEND_API_KEY`, development emails (verification, reset) are written to
`server/.dev-mailbox/`; open the HTML file to follow the link.

- Web client: <http://localhost:5173>
- API liveness: <http://localhost:4000/api/v1/health>
- API readiness: <http://localhost:4000/api/v1/ready> (includes MongoDB and Redis)

Stop the infrastructure with `pnpm infra:down` (data is kept; `docker compose down -v`
deletes it). The API refuses to start if MongoDB (or required Redis) is unreachable.

## Scripts (run from the repository root)

| Command             | What it does                                                          |
| ------------------- | --------------------------------------------------------------------- |
| `pnpm dev`          | Builds `shared`, then runs shared (watch), server and client together |
| `pnpm dev:client`   | Client only (`pnpm --filter @eventra/client dev`)                     |
| `pnpm dev:server`   | Server only (`pnpm --filter @eventra/server dev`)                     |
| `pnpm build`        | Builds every package in dependency order                              |
| `pnpm start`        | Starts the built server (`server/dist`)                               |
| `pnpm test`         | Unit + HTTP tests in every package (no infrastructure needed)         |
| `pnpm test:infra`   | MongoDB/Redis integration tests (requires `pnpm infra:up`)            |
| `pnpm infra:up`     | `docker compose up -d --wait`: start MongoDB + Redis, wait for health |
| `pnpm infra:down`   | `docker compose down`: stop them (volumes kept)                       |
| `pnpm db:indexes`   | Inspect MongoDB indexes; `pnpm db:indexes apply` creates missing ones |
| `pnpm lint`         | ESLint (flat config, type-aware) across the whole workspace           |
| `pnpm format`       | Formats everything with Prettier                                      |
| `pnpm format:check` | Verifies formatting without writing                                   |
| `pnpm typecheck`    | `tsc --noEmit` in every package                                       |
| `pnpm check`        | format:check + lint + typecheck + test + build                        |

## Environment variables

Each app has its own `.env.example`. Real `.env` files are git-ignored.

**Server (`server/.env`)** — validated with Zod at startup; see
[server/README.md](server/README.md#environment-configuration) for details.

| Variable                                                                                   | Status                             |
| ------------------------------------------------------------------------------------------ | ---------------------------------- |
| `NODE_ENV`, `PORT`, `CLIENT_URL`, `LOG_LEVEL`                                              | Used now (safe local defaults)     |
| `TRUST_PROXY`, `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`, `SHUTDOWN_TIMEOUT_MS`             | Used now (safe local defaults)     |
| `MONGODB_URI`, `DATABASE_NAME`, `MONGODB_*` timeouts/pool/retries                          | Used now; URI required in prod     |
| `REDIS_URL`, `REDIS_REQUIRED`, `REDIS_*` timeouts/retries                                  | Used now; URL required in prod     |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, token TTLs, cookie settings, `GOOGLE_CLIENT_ID` | Used now; secrets required in prod |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`                        | Optional; payments module          |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`                     | Optional; enables profile photos   |
| `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_DELIVERY`                                           | Used now; required in production   |

**Client (`client/.env`)** — public values only, bundled into the browser:

| Variable                | Status                                                |
| ----------------------- | ----------------------------------------------------- |
| `VITE_API_BASE_URL`     | Used now (defaults to `http://localhost:4000/api/v1`) |
| `VITE_GOOGLE_CLIENT_ID` | Optional; shows "Continue with Google"                |

## API conventions (summary)

- Every route lives under `/api/v1`.
- Success: `{ success: true, message, data, meta: { requestId, pagination? } }`
- Error: `{ success: false, message, error: { code, details? }, meta: { requestId } }`
- Every response carries an `X-Request-Id` header matching `meta.requestId`.
- `GET /api/v1/health` = liveness of the process only (never touches MongoDB/Redis);
  `GET /api/v1/ready` = readiness to receive traffic (MongoDB + Redis pings, 200/503).
