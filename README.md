# Eventra

Eventra is an event discovery, management and ticketing platform: customers find
events and buy tickets, organizers run events from a studio (tickets, check-in,
finance, marketing), and platform administrators moderate and operate the
marketplace. It is a TypeScript **modular monolith** in a pnpm monorepo.

> **Deployment status:** the infrastructure is prepared (Docker image, Render
> blueprint, Vercel config, CI/CD workflows) but **Eventra has not been
> deployed**. No production URL exists. See [docs/deployment.md](docs/deployment.md)
> and [docs/production-readiness.md](docs/production-readiness.md).

## Contents

- [Features](#features) · [Architecture](#architecture) · [Repository structure](#repository-structure)
- [Local setup](#local-setup) · [Scripts](#scripts) · [Environment variables](#environment-variables)
- [Lifecycles](#lifecycles) · [Background jobs](#background-jobs) · [Authorization](#authorization)
- [API](#api) · [Testing](#testing) · [Deployment](#deployment) · [Known limitations](#known-limitations)
- [Demo guide](docs/demo-guide.md) · [Documentation index](#documentation-index)

## Features

| Area            | What exists                                                                                                                                                                       |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts        | Email/password (Argon2id) with verification and reset, optional Google sign-in, rotating refresh sessions, session list/revoke, profile, account deletion                         |
| Organizations   | Multi-tenant organizations, verification, roles and a permissions matrix, invitations, team management                                                                            |
| Events          | Multi-step editor, categories, venues, images (Cloudinary), publish rules, cancellation workflow, moderation                                                                      |
| Discovery       | Homepage feeds, full-text search with filters, event pages, organizer profiles, wishlist, deterministic recommendations, SEO metadata, sitemap                                    |
| Commerce        | Atomic inventory reservations with expiry, bookings, coupons, Razorpay orders/verification/webhooks with reconciliation, policy-based refunds                                     |
| Tickets         | Issued tickets with HMAC QR credentials, PDF tickets, email delivery, camera QR check-in, attendee management                                                                     |
| Organizer tools | Dashboard, bookings management, finance and CSV export, analytics, reviews, notifications, marketing campaigns, reports                                                           |
| Super Admin     | Users, organizations, event/review moderation, payment/refund oversight, plans, platform settings and maintenance mode, immutable audit log                                       |
| AI (optional)   | Claude-powered event description and marketing copy, sales insights, support assistant — off unless `AI_PROVIDER=anthropic` and a key are set; per-user/org limits and usage logs |

## Architecture

```mermaid
flowchart LR
  B[Browser SPA<br/>React 19 + Vite] -->|HTTPS JSON /api/v1| API[Express 5 API<br/>Node.js 22]
  API --> M[(MongoDB replica set<br/>transactions)]
  API --> R[(Redis)]
  W[Worker process<br/>BullMQ] --> M
  W --> R
  API -->|orders, refunds| RZ[Razorpay]
  RZ -->|signed webhooks| API
  API --> RS[Resend email]
  W --> RS
  API --> CL[Cloudinary]
  B -->|signed uploads| CL
  API -.optional.-> AI[Anthropic Claude]
```

- **Client** (`client/`): React 19, TypeScript, Vite, Tailwind CSS 4, Radix UI,
  React Router (lazy routes), TanStack Query, Zustand, Axios, Motion.
- **Server** (`server/`): Express 5, Mongoose 9, Zod 4, ioredis + BullMQ, Pino.
  Feature modules (`server/src/modules/*`) own their model, service and routes;
  `services.ts` wires them; `routes/index.ts` mounts them.
- **Shared** (`shared/`): types and runtime constants (status machines,
  permissions) used by both apps.
- Money is stored as integer paise; every multi-document write (reservation,
  booking confirmation, ticket issuance, refunds) runs in a MongoDB transaction;
  external calls (Razorpay, email) never run inside a transaction — they go
  through a transactional **outbox** with retries.

### Data model (main relationships)

```mermaid
erDiagram
  USER ||--o{ MEMBERSHIP : has
  ORGANIZATION ||--o{ MEMBERSHIP : has
  ROLE ||--o{ MEMBERSHIP : grants
  ORGANIZATION ||--o{ EVENT : organizes
  ORGANIZATION ||--o{ VENUE : owns
  CATEGORY ||--o{ EVENT : classifies
  EVENT ||--o{ TICKET_TYPE : sells
  USER ||--o{ RESERVATION : holds
  TICKET_TYPE ||--o{ RESERVATION : "inventory held"
  RESERVATION }o--|| BOOKING : "confirmed into"
  USER ||--o{ BOOKING : places
  EVENT ||--o{ BOOKING : for
  BOOKING ||--o{ PAYMENT : "paid by"
  BOOKING ||--o{ REFUND : "refunded by"
  BOOKING ||--o{ ISSUED_TICKET : issues
  ISSUED_TICKET ||--o{ CHECKIN_LOG : "scanned in"
  EVENT ||--o{ REVIEW : receives
  COUPON }o--o{ BOOKING : discounts
  USER ||--o{ AUDIT_LOG : "acts in"
```

## Repository structure

```
client/            React SPA (features/, components/, layouts/, app/routes.tsx)
server/            Express API + worker
  src/modules/     feature modules (auth, events, reservations, bookings, payments, …)
  src/jobs/        BullMQ email worker and maintenance scheduler
  src/scripts/     db-indexes, db-migrate, dev seed and dev user
  tests/           app (unit/HTTP), db (MongoDB integration), infra, e2e server, perf
shared/            shared types and constants (built to dist/)
e2e/               Playwright journeys + accessibility/responsive audit
docs/              module documentation, deployment, security, testing
.github/workflows/ CI (ci.yml) and gated deploy (deploy.yml)
Dockerfile, render.yaml, vercel.json, docker-compose.yml
```

## Local setup

Prerequisites: Node.js `>= 22.12`, pnpm `10.x` (pinned in `package.json`),
Docker with Compose v2 (or your own MongoDB replica set + Redis).

```bash
pnpm install                         # also builds @eventra/shared
pnpm infra:up                        # MongoDB replica set (127.0.0.1:27018) + Redis (127.0.0.1:6379)
cp server/.env.example server/.env   # optional: defaults point at the Compose services
cp client/.env.example client/.env   # optional
pnpm db:indexes apply                # create MongoDB indexes
pnpm --filter @eventra/server dev:seed   # optional demo data (see docs/demo-guide.md)
pnpm dev                             # API + worker + web client
```

- Web client <http://localhost:5173> · API <http://localhost:4000/api/v1/health>
  (liveness) and `/api/v1/ready` (MongoDB + Redis).
- Without `RESEND_API_KEY`, development emails are written to
  `server/.dev-mailbox/` (open the HTML file to follow verification links).
- Without Razorpay keys, paid checkout reports payments as unavailable; free
  tickets work. Without Cloudinary, image upload is disabled. Without an AI key,
  AI features are hidden.

## Scripts

Run from the repository root.

| Command                                          | What it does                                                      |
| ------------------------------------------------ | ----------------------------------------------------------------- |
| `pnpm dev`                                       | Builds `shared`, then runs shared (watch), API, worker and client |
| `pnpm build`                                     | Builds every package                                              |
| `pnpm check`                                     | format:check + lint + typecheck + unit tests + build              |
| `pnpm test`                                      | Unit + HTTP tests (no database needed)                            |
| `pnpm --filter @eventra/server test:integration` | MongoDB integration tests (`TEST_MONGODB_URI`, replica set)       |
| `pnpm test:infra`                                | MongoDB/Redis infrastructure tests                                |
| `pnpm test:coverage`                             | Server (app + db) and client tests with coverage gates            |
| `pnpm test:e2e`                                  | Playwright journeys and accessibility audit (needs a replica set) |
| `pnpm --filter @eventra/server perf`             | Local load test against a throwaway database                      |
| `pnpm db:indexes` / `pnpm db:indexes apply`      | Inspect / create MongoDB indexes                                  |
| `pnpm db:migrate` / `… apply`                    | Inspect / apply versioned data migrations                         |
| `pnpm audit:deps`                                | `pnpm audit` of dependencies                                      |
| `pnpm infra:up` / `pnpm infra:down`              | Start / stop local MongoDB + Redis                                |
| `pnpm lint`, `pnpm format`, `pnpm typecheck`     | Lint, format, type-check                                          |

## Environment variables

Full reference: [docs/environment.md](docs/environment.md). Each app has a
committed `.env.example`; real `.env` files are git-ignored. In production the
API refuses to start when a required variable is missing and lists the variable
**names** only.

- **Server (required in production):** `NODE_ENV`, `CLIENT_URL`, `MONGODB_URI`,
  `REDIS_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `TICKET_QR_SECRET`,
  `RESEND_API_KEY`, `EMAIL_FROM`.
- **Server (optional integrations):** `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` /
  `RAZORPAY_WEBHOOK_SECRET`, `CLOUDINARY_*`, `GOOGLE_CLIENT_ID`, `AI_PROVIDER` /
  `AI_API_KEY` / `AI_MODEL`, `SUPPORT_EMAIL`, `PLATFORM_FEE_BPS`, `BOOKING_TAX_BPS`.
- **Client (public, bundled):** `VITE_API_BASE_URL`, `VITE_GOOGLE_CLIENT_ID`,
  `VITE_SITE_URL` (canonical origin for SEO tags; defaults to the current origin).

## Lifecycles

### Reservation → booking → payment

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer
  participant API
  participant DB as MongoDB
  participant RZ as Razorpay
  C->>API: POST /reservations (ticket types, quantities)
  API->>DB: tx: decrement available, increment reserved, create hold (TTL 10 min)
  C->>API: create booking (coupon, quote)
  API->>DB: booking pending_payment (idempotency key)
  C->>API: POST /bookings/:id/payment-order
  API->>RZ: create order (outside any transaction)
  C->>RZ: pays in Razorpay Checkout
  C->>API: POST /payments/verify (signature)
  RZ-->>API: webhook payment.captured (signature-checked, deduplicated)
  API->>DB: tx: booking confirmed, reserved→sold, tickets issued, outbox email
  Note over API,DB: payment-reconcile job catches missed callbacks/webhooks
```

Free bookings skip Razorpay and confirm directly.

### Status machines

```mermaid
stateDiagram-v2
  direction LR
  state "Reservation" as R {
    [*] --> active
    active --> confirmed
    active --> expired
    active --> cancelled
  }
  state "Booking" as B {
    [*] --> pending_payment
    pending_payment --> confirmed
    pending_payment --> payment_failed
    payment_failed --> pending_payment
    payment_failed --> confirmed
    pending_payment --> expired
    expired --> confirmed: late payment, tickets still available
    expired --> refund_pending: late payment, sold out
    confirmed --> refund_pending
    confirmed --> partially_refunded
    confirmed --> refunded
    confirmed --> cancelled
    refund_pending --> confirmed: refund rejected
    refund_pending --> partially_refunded
    refund_pending --> refunded
    partially_refunded --> refunded
  }
```

```mermaid
stateDiagram-v2
  direction LR
  state "Payment record" as P {
    [*] --> creating
    creating --> created
    creating --> creation_failed
    created --> pending
    pending --> authorized
    authorized --> captured
    created --> captured
    pending --> failed
    created --> abandoned
  }
  state "Refund" as F {
    [*] --> requested
    requested --> approved
    requested --> rejected
    approved --> processing
    processing --> succeeded
    processing --> failed
  }
  state "Issued ticket" as T {
    [*] --> valid
    valid --> used: QR scanned (atomic)
    used --> valid: check-in reversed
    valid --> cancelled
    valid --> refunded
    valid --> revoked
  }
```

### QR check-in

```mermaid
sequenceDiagram
  actor S as Staff (checkin permission)
  participant API
  participant DB as MongoDB
  S->>API: POST …/events/:eventId/checkin/scan { code }
  API->>API: verify EVT1 HMAC credential (TICKET_QR_SECRET)
  API->>DB: find ticket by credential hash (event-scoped)
  API->>DB: block if a cancellation/refund is in progress
  API->>DB: atomic update status valid → used (only one scan can win)
  API->>DB: append check-in log
  API-->>S: admitted | already_used | cancelled | wrong_event | invalid
```

## Background jobs

Run by the worker (`node dist/worker.js`) through BullMQ repeatable jobs; every
job is idempotent and has a MongoDB-side sweep, so losing Redis only delays work.

```mermaid
flowchart LR
  subgraph Worker
    E[email queue] --> RS[Resend]
    S[maintenance scheduler]
  end
  S --> RE[reservation-expiry · 30 s]
  S --> BE[booking-expiry · 60 s]
  S --> OD[outbox-dispatch · 15 s]
  S --> PR[payment-reconcile · 2 min]
  S --> RR[refund-reconcile · 2 min]
  S --> TI[ticket-issuance-sweep · 5 min]
  S --> RC[reservation-reconcile · 5 min]
  S --> PP[event-pricing-refresh · 5 min]
  S --> MC[media-cleanup · 5 min]
  S --> EC[event-cancellation-sweep · 10 min]
  S --> SS[subscription-sweep · 60 min]
  OD --> E
```

## Authorization

```mermaid
flowchart TD
  Req[Request] --> Auth{Bearer access token valid?}
  Auth -- no --> U401[401]
  Auth -- yes --> Susp{User suspended / deactivated?}
  Susp -- yes --> U403[403]
  Susp -- no --> Area{Route area}
  Area -- customer --> Own[Resource must belong to the user]
  Area -- organizer --> Mem{Active membership in :organizationId?}
  Mem -- no --> N404[404 — tenant isolation]
  Mem -- yes --> OrgS{Organization suspended?}
  OrgS -- yes, unless route allows it --> O403[403 ORGANIZATION_SUSPENDED]
  OrgS -- no --> Perm{Role grants the permission? e.g. checkin.scan, finance.read}
  Perm -- no --> P403[403]
  Perm -- yes --> OK[Handler]
  Area -- admin --> PA{platformRole super_admin?}
  PA -- no --> A403[403]
  PA -- yes --> OK
```

Details: [docs/rbac.md](docs/rbac.md), [docs/authentication.md](docs/authentication.md),
[docs/super-admin.md](docs/super-admin.md).

## API

All routes are under `/api/v1`. Responses use one envelope:
`{ success, message, data, meta: { requestId, pagination? } }`; errors:
`{ success: false, message, error: { code, details? }, meta }`. Every response
carries `X-Request-Id`.

| Area                    | Prefix / examples                                                                                                                                       | Docs                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Health                  | `GET /health`, `GET /ready`                                                                                                                             | [infrastructure](docs/infrastructure.md)                                                              |
| Auth & account          | `/auth/*` (register, login, refresh, logout, sessions, Google), `/users/me/*`                                                                           | [authentication](docs/authentication.md), [accounts](docs/accounts.md)                                |
| Discovery               | `GET /marketplace/home`, `GET /events?q=…`, `GET /events/:slug`, `/categories`, `GET /seo/sitemap.xml`                                                  | [marketplace](docs/marketplace.md)                                                                    |
| Reservations & bookings | `POST /reservations`, `/reservations/:groupId`, `/bookings`, `/bookings/:id/cancel`                                                                     | [reservations](docs/reservations.md), [bookings](docs/bookings.md)                                    |
| Payments                | `POST /bookings/:id/payment-order`, `POST /payments/verify`, `POST /payments/webhooks/razorpay`                                                         | [payments](docs/payments.md)                                                                          |
| Refunds                 | `GET /bookings/:id/refund-eligibility`, `POST /bookings/:id/refunds`, organizer approve/reject                                                          | [refunds](docs/refunds.md)                                                                            |
| Tickets                 | `/tickets`, `/tickets/:ref/qr`, `/tickets/:ref/pdf`, `/bookings/:id/tickets.pdf`                                                                        | [digital tickets](docs/digital-tickets.md)                                                            |
| Organizer               | `/organizations/:id/{events,tickets,venues,coupons,team,studio,reports,marketing,ai}`, check-in `…/events/:eventId/checkin/{scan,attendees,stats,logs}` | [organizations](docs/organizations.md), [studio](docs/studio-finance.md), [check-in](docs/checkin.md) |
| Engagement              | `/notifications`, reviews under `/events/:slug/reviews`, `/marketing/unsubscribe`                                                                       | [engagement](docs/engagement.md)                                                                      |
| Super Admin             | `/admin/{dashboard,users,organizations,events,reviews,oversight,plans,settings,ai-usage}`                                                               | [super admin](docs/super-admin.md)                                                                    |
| AI                      | `/organizations/:id/ai/*`, `/recommendations`, `/support/assistant`, `/ai/usage/me`                                                                     | [ai](docs/ai.md)                                                                                      |

Each module document lists its endpoints, request validation, permissions and
error codes. Server conventions (middleware order, errors, logging):
[server/README.md](server/README.md).

## Testing

| Suite                                | Command                                       | Last local result (2026-12-06)                                 |
| ------------------------------------ | --------------------------------------------- | -------------------------------------------------------------- |
| Format, lint, typecheck, unit, build | `pnpm check`                                  | passing (server 122 tests, client 181)                         |
| Server unit + MongoDB integration    | `pnpm --filter @eventra/server test:coverage` | 436 tests passing, coverage gates met                          |
| Client                               | `pnpm --filter @eventra/client test`          | 181 tests passing                                              |
| E2E + accessibility                  | `pnpm test:e2e`                               | 7 passing: 3 role journeys + axe/responsive audit of 17 pages  |
| Load                                 | `pnpm --filter @eventra/server perf`          | 0 errors; see [performance report](docs/performance-report.md) |
| Dependencies                         | `pnpm audit:deps`                             | no known vulnerabilities                                       |

Strategy, coverage thresholds, fakes (Razorpay, email, AI) and how to run each
suite: [docs/testing.md](docs/testing.md). Security review:
[docs/security-audit.md](docs/security-audit.md). Accessibility:
[docs/accessibility.md](docs/accessibility.md).

## Deployment

Target: Vercel (web), Render web service + background worker (Docker image),
MongoDB Atlas, Upstash Redis, Resend, Cloudinary, Razorpay. CI runs on every
pull request; deploys run only after CI passes on `main`, through a protected
GitHub environment. Live payments are never enabled automatically.

Step-by-step with every manual action: [docs/deployment.md](docs/deployment.md).

## Known limitations

- **Not deployed.** No hosting accounts or production credentials were available;
  the Docker image is built in CI only (Docker was unavailable on the development
  machine), and no backup restore drill has been run.
- **Integrations need credentials:** Razorpay (test/live keys and webhook),
  Resend (verified domain), Cloudinary, Google OAuth and Anthropic were exercised
  only through test fakes and local stubs.
- **SEO is client-rendered.** Google/Bing render JavaScript and read per-page
  titles, canonical URLs and Event JSON-LD; link-preview bots that don't run
  JavaScript see only the defaults in `index.html`. The sitemap is served by
  the API (`/api/v1/seo/sitemap.xml`) and referenced from `robots.txt`.
- **Load numbers are single-machine** (API, database and load generator on one
  workstation): they show relative cost and correctness under concurrency, not
  production capacity.
- Single currency (INR) and Razorpay only; no seat maps; no native mobile app;
  outbox messages don't carry the originating request id; automated
  accessibility checks cover only part of WCAG (see the manual checklist).

## Documentation index

[authentication](docs/authentication.md) · [accounts](docs/accounts.md) ·
[organizations](docs/organizations.md) · [rbac](docs/rbac.md) ·
[catalog](docs/catalog.md) · [events](docs/events.md) ·
[media & venues](docs/media-venues.md) · [tickets](docs/tickets.md) ·
[marketplace](docs/marketplace.md) · [customers](docs/customers.md) ·
[reservations](docs/reservations.md) · [bookings](docs/bookings.md) ·
[payments](docs/payments.md) · [refunds](docs/refunds.md) ·
[digital tickets](docs/digital-tickets.md) · [check-in](docs/checkin.md) ·
[studio & finance](docs/studio-finance.md) · [engagement](docs/engagement.md) ·
[super admin](docs/super-admin.md) · [ai](docs/ai.md) ·
[frontend](docs/frontend.md) · [infrastructure](docs/infrastructure.md) ·
[deployment](docs/deployment.md) · [environment](docs/environment.md) ·
[testing](docs/testing.md) · [security audit](docs/security-audit.md) ·
[performance](docs/performance-report.md) · [accessibility](docs/accessibility.md) ·
[production readiness](docs/production-readiness.md) · [demo guide](docs/demo-guide.md)
