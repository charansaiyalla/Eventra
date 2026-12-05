# Eventra

Event discovery, management and ticketing platform, organised as a pnpm monorepo
(modular monolith).

| Package           | Path      | Stack                                                                                    |
| ----------------- | --------- | ---------------------------------------------------------------------------------------- |
| `@eventra/client` | `client/` | React 19, TypeScript, Vite, Tailwind CSS 4, React Router, TanStack Query, Zustand, Axios |
| `@eventra/server` | `server/` | Node.js, Express 5, TypeScript, Pino, Zod, Vitest (MongoDB/Redis arrive in Module 03)    |
| `@eventra/shared` | `shared/` | Framework-agnostic TypeScript types and constants used by both apps                      |

Other top-level folders: `docs/` (project documentation), `infrastructure/` (deployment and
infra config), `.github/` (CI workflows).

**Backend architecture, middleware order, response/error conventions, logging policy and
limitations are documented in [server/README.md](server/README.md).**

## Prerequisites

- Node.js `>= 22.12`
- pnpm `10.x` (the exact version is pinned in `package.json` → `packageManager`)

## Getting started

```bash
pnpm install                         # also builds @eventra/shared (postinstall)
cp server/.env.example server/.env   # optional: every core variable has a local default
cp client/.env.example client/.env   # optional
pnpm dev
```

- Web client: <http://localhost:5173>
- API liveness: <http://localhost:4000/api/v1/health>
- API readiness: <http://localhost:4000/api/v1/ready>

## Scripts (run from the repository root)

| Command             | What it does                                                          |
| ------------------- | --------------------------------------------------------------------- |
| `pnpm dev`          | Builds `shared`, then runs shared (watch), server and client together |
| `pnpm dev:client`   | Client only (`pnpm --filter @eventra/client dev`)                     |
| `pnpm dev:server`   | Server only (`pnpm --filter @eventra/server dev`)                     |
| `pnpm build`        | Builds every package in dependency order                              |
| `pnpm start`        | Starts the built server (`server/dist`)                               |
| `pnpm test`         | Runs every package's tests (backend: Vitest + Supertest)              |
| `pnpm lint`         | ESLint (flat config, type-aware) across the whole workspace           |
| `pnpm format`       | Formats everything with Prettier                                      |
| `pnpm format:check` | Verifies formatting without writing                                   |
| `pnpm typecheck`    | `tsc --noEmit` in every package                                       |
| `pnpm check`        | format:check + lint + typecheck + test + build                        |

## Environment variables

Each app has its own `.env.example`. Real `.env` files are git-ignored.

**Server (`server/.env`)** — validated with Zod at startup; see
[server/README.md](server/README.md#environment-configuration) for details.

| Variable                                                                       | Status                          |
| ------------------------------------------------------------------------------ | ------------------------------- |
| `NODE_ENV`, `PORT`, `CLIENT_URL`, `LOG_LEVEL`                                  | Used now (safe local defaults)  |
| `TRUST_PROXY`, `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`, `SHUTDOWN_TIMEOUT_MS` | Used now (safe local defaults)  |
| `MONGODB_URI`, `REDIS_URL`                                                     | Optional; Module 03             |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`                                      | Optional; authentication module |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`            | Optional; payments module       |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`         | Optional; media module          |
| `RESEND_API_KEY`                                                               | Optional; notifications module  |

**Client (`client/.env`)** — public values only, bundled into the browser:

| Variable            | Status                                                |
| ------------------- | ----------------------------------------------------- |
| `VITE_API_BASE_URL` | Used now (defaults to `http://localhost:4000/api/v1`) |

## API conventions (summary)

- Every route lives under `/api/v1`.
- Success: `{ success: true, message, data, meta: { requestId, pagination? } }`
- Error: `{ success: false, message, error: { code, details? }, meta: { requestId } }`
- Every response carries an `X-Request-Id` header matching `meta.requestId`.
- `GET /api/v1/health` = liveness of the process only; `GET /api/v1/ready` = readiness to
  receive traffic (dependency checks plug in from Module 03).
