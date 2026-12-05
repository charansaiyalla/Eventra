# Eventra

Event discovery, management and ticketing platform, organised as a pnpm monorepo.

| Package           | Path      | Stack                                                                                    |
| ----------------- | --------- | ---------------------------------------------------------------------------------------- |
| `@eventra/client` | `client/` | React 19, TypeScript, Vite, Tailwind CSS 4, React Router, TanStack Query, Zustand, Axios |
| `@eventra/server` | `server/` | Node.js, Express 5, TypeScript, Pino, Zod, Mongoose (connection arrives in Module 02)    |
| `@eventra/shared` | `shared/` | Framework-agnostic TypeScript types and constants used by both apps                      |

Other top-level folders: `docs/` (project documentation), `infrastructure/` (deployment and
infra config), `.github/` (CI workflows).

## Prerequisites

- Node.js `>= 22.12`
- pnpm `10.x` (the exact version is pinned in `package.json` → `packageManager`)

## Getting started

```bash
pnpm install                         # also builds @eventra/shared (postinstall)
cp server/.env.example server/.env   # optional: every Module 01 variable has a local default
cp client/.env.example client/.env   # optional
pnpm dev
```

- Web client: <http://localhost:5173>
- API health: <http://localhost:4000/api/v1/health>

## Scripts (run from the repository root)

| Command             | What it does                                                          |
| ------------------- | --------------------------------------------------------------------- |
| `pnpm dev`          | Builds `shared`, then runs shared (watch), server and client together |
| `pnpm dev:client`   | Client only (`pnpm --filter @eventra/client dev`)                     |
| `pnpm dev:server`   | Server only (`pnpm --filter @eventra/server dev`)                     |
| `pnpm build`        | Builds every package in dependency order                              |
| `pnpm start`        | Starts the built server (`server/dist`)                               |
| `pnpm lint`         | ESLint (flat config, type-aware) across the whole workspace           |
| `pnpm format`       | Formats everything with Prettier                                      |
| `pnpm format:check` | Verifies formatting without writing                                   |
| `pnpm typecheck`    | `tsc --noEmit` in every package                                       |
| `pnpm check`        | format:check + lint + typecheck + build                               |

## Environment variables

Each app has its own `.env.example`. Real `.env` files are git-ignored.

**Server (`server/.env`)**

| Variable                                                               | Status                                    |
| ---------------------------------------------------------------------- | ----------------------------------------- |
| `NODE_ENV`, `PORT`, `CLIENT_URL`, `LOG_LEVEL`                          | Used now (validated; safe local defaults) |
| `MONGODB_URI`                                                          | Module 02 (database)                      |
| `REDIS_URL`                                                            | Later module (caching/queues)             |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`                              | Later module (authentication)             |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`    | Later module (payments)                   |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Later module (media uploads)              |
| `RESEND_API_KEY`                                                       | Later module (email)                      |

**Client (`client/.env`)** — public values only, bundled into the browser:

| Variable            | Status                                                |
| ------------------- | ----------------------------------------------------- |
| `VITE_API_BASE_URL` | Used now (defaults to `http://localhost:4000/api/v1`) |

## Health endpoint

`GET /api/v1/health` reports **application liveness only** (the HTTP process is up). It does
not check MongoDB or any other dependency; a separate readiness check will be added together
with those connections.
