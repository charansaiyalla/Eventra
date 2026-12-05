# @eventra/server

Eventra REST API: Express 5 + TypeScript, organised as a modular monolith.

## Commands

Run from the repository root (or drop the `--filter` part inside `server/`):

| Command                                    | Purpose                                                 |
| ------------------------------------------ | ------------------------------------------------------- |
| `pnpm --filter @eventra/server dev`        | Development server with reload (`tsx watch`)            |
| `pnpm --filter @eventra/server build`      | Compile to `server/dist`                                |
| `pnpm --filter @eventra/server start`      | Run the compiled server                                 |
| `pnpm --filter @eventra/server test`       | Unit + HTTP integration tests (no infrastructure)       |
| `pnpm --filter @eventra/server test:infra` | MongoDB/Redis integration tests (needs `pnpm infra:up`) |
| `pnpm --filter @eventra/server test:watch` | Unit + HTTP tests in watch mode                         |
| `pnpm --filter @eventra/server typecheck`  | Type check `src`, `tests` and configs                   |
| `pnpm --filter @eventra/server db:indexes` | Inspect / `apply` MongoDB indexes                       |

`test` needs no MongoDB, Redis or network: it runs the full Express pipeline in memory with
Supertest. `test:infra` runs against the Docker Compose replica set and Redis.

**MongoDB, Redis, BullMQ, transactions, indexes and troubleshooting are documented in
[docs/infrastructure.md](../docs/infrastructure.md).**

## Architecture

```
src/
├── config/                   Environment + derived application config
│   ├── env.ts                Only module that reads process.env (Zod-validated)
│   ├── app.config.ts         Typed AppConfig built from env (injected into createApp)
│   ├── cors.config.ts        CORS allow-list and options
│   └── infrastructure.config.ts  Typed MongoDB / Redis settings
├── infrastructure/           Technical integrations, independent of Express
│   ├── infrastructure.ts     Owns MongoDB + Redis: connect, readiness checks, shutdown hooks
│   ├── database/
│   │   ├── mongo.connection.ts   MongoDatabase: retries, events, status, ping, close
│   │   ├── mongoose.config.ts    Global Mongoose settings + baseSchemaOptions
│   │   ├── transaction.ts        runInTransaction()
│   │   └── indexes/              Index inspect/apply + registry of indexed models
│   ├── redis/redis.connection.ts RedisConnection: the API's single ioredis client
│   ├── queue/queue.config.ts     BullMQ connection options and job defaults (no queues yet)
│   ├── lifecycle/app-lifecycle.ts   Shutdown state, readiness checks, shutdown hooks
│   ├── dependency-error.ts   Safe dependency errors + backoff helper
│   ├── redact.ts             Credential-free connection strings for logs
│   └── logging/
│       ├── logger.ts         The single Pino logger
│       └── request-logger.ts pino-http request logging
├── jobs/                     Future BullMQ worker process (empty)
├── scripts/db-indexes.ts     `pnpm db:indexes` command
├── middleware/               Cross-cutting request processing (see order below)
├── modules/                  Domain modules: <name>.routes / .controller / .service / .schemas
│   ├── health/               /health and /ready
│   └── examples/             Dev-only demo of validation and error handling
├── routes/index.ts           Central registry of every module router under /api/v1
├── types/express.d.ts        Request augmentation (requestId, rateLimit)
├── utils/                    AppError, response helpers, validation helpers
├── app.ts                    createApp(): composes the Express app, no side effects
└── server.ts                 HTTP server lifecycle: start, signals, graceful shutdown
tests/
├── helpers/                  createTestApp(): real pipeline with test config
├── unit/
├── integration/              HTTP pipeline (Supertest)
└── infrastructure/           Real MongoDB replica set + Redis (Vitest project "infra")
```

Responsibilities:

- **`app.ts`** only composes middleware and routes. It never listens on a port or registers
  signal handlers, so tests import it directly. Its dependencies (`AppConfig`,
  `AppLifecycle`) are passed in.
- **`server.ts`** owns the process: connects infrastructure (MongoDB, then Redis), then
  creates the HTTP server and listens; handles signals and shutdown.
- **`infrastructure/`** never imports Express; the app reaches it only through lifecycle
  readiness checks (and, in later modules, services).
- **Modules** follow `routes → controller → service`. Routers are factories
  (`createXRouter(deps)`) and are registered only in `routes/index.ts`.

## Middleware order

| #   | Middleware                         | Why here                                                        |
| --- | ---------------------------------- | --------------------------------------------------------------- |
| 1   | `requestIdMiddleware`              | Every later log line and response needs the ID                  |
| 2   | `requestLogger` (pino-http)        | Times the whole request; attaches `req.log` with the ID         |
| 3   | `securityMiddleware` (Helmet)      | Security headers on every response, including errors            |
| 4   | CORS                               | Answers preflights; rejects disallowed origins before any work  |
| 5   | `express.json({ limit: '100kb' })` | Parses JSON bodies only                                         |
| 6   | `/api/v1` router                   | See below                                                       |
| 6a  | ↳ health router                    | `/health`, `/ready`: never rate limited, answer during shutdown |
| 6b  | ↳ shutdown guard                   | 503 + `Connection: close` for new requests while draining       |
| 6c  | ↳ rate limiter                     | General API traffic limit                                       |
| 6d  | ↳ module routers                   | `/examples` (dev only); future modules                          |
| 7   | `notFoundMiddleware`               | 404 `ROUTE_NOT_FOUND`                                           |
| 8   | `createErrorMiddleware`            | The only place errors become responses                          |

URL-encoded bodies are not parsed: the API is JSON-only. Raw-body parsing for payment webhooks
will be added on the webhook route itself.

## API versioning

All routes are mounted under `API_PREFIX` (`/api/v1`, from `@eventra/shared`). A future
breaking version is added as a second router (`/api/v2`) alongside v1, not by changing v1.

## Response format

Types live in `@eventra/shared` (`ApiSuccessResponse`, `ApiErrorResponse`) and are shared
with the client.

```jsonc
// Success — sendSuccess(req, res, { data, message?, statusCode?, pagination? })
{
  "success": true,
  "message": "Eventra API is healthy",
  "data": { "status": "healthy", "service": "eventra-api", "...": "..." },
  "meta": { "requestId": "1b4e28ba-2fa1-4d2b-883f-0016d3cca427" }
}

// Error — produced only by the error middleware
{
  "success": false,
  "message": "A validation error occurred",
  "error": {
    "code": "VALIDATION_ERROR",
    "details": [
      { "location": "body", "path": "quantity", "message": "Too big: expected number to be <=10", "code": "too_big" }
    ]
  },
  "meta": { "requestId": "1b4e28ba-2fa1-4d2b-883f-0016d3cca427" }
}
```

- `meta.pagination` (`page`, `limit`, `totalItems`, `totalPages`) is added only by list
  endpoints.
- `meta.requestId` always equals the `X-Request-Id` response header.

## Error handling

- Throw `AppError` (or use `AppError.badRequest/notFound/conflict/internal`) anywhere.
  Fields: `statusCode`, `code` (machine-readable), `message` (safe for clients), optional
  `details`, `isOperational` (defaults to true for 4xx, false for 5xx) and `cause` (logs only).
- Express 5 forwards rejected promises from async handlers automatically, so there is **no
  `asyncHandler` wrapper**. Just `throw` or `await`.
- `error.middleware.ts` normalizes everything:

| Source                                           | Status  | Code                                    |
| ------------------------------------------------ | ------- | --------------------------------------- |
| `AppError`                                       | its own | its own                                 |
| Zod validation (middleware or thrown `ZodError`) | 400     | `VALIDATION_ERROR`                      |
| Malformed JSON                                   | 400     | `INVALID_JSON`                          |
| Body over 100 kB                                 | 413     | `PAYLOAD_TOO_LARGE`                     |
| Unknown route                                    | 404     | `ROUTE_NOT_FOUND`                       |
| Known path, wrong method                         | 405     | `METHOD_NOT_ALLOWED` (+ `Allow` header) |
| Disallowed CORS origin                           | 403     | `CORS_ORIGIN_DENIED`                    |
| Rate limit exceeded                              | 429     | `RATE_LIMITED` (+ `Retry-After`)        |
| Request during shutdown                          | 503     | `SERVICE_SHUTTING_DOWN`                 |
| Anything else                                    | 500     | `INTERNAL_SERVER_ERROR`                 |

- **Production:** unexpected errors return only `"An unexpected error occurred"`. No stack,
  no internal message.
- **Development/test:** unexpected errors include the original message and `error.stack`.
- Errors are logged once, on the request's log line: `errorCode` is attached, 4xx lines are
  `warn`, and unexpected errors are `error` with the full error and stack (server logs only).

## Request validation

`validate(schemas, handler)` in `middleware/validate.middleware.ts` parses `params`, `query`
and `body` with Zod before the controller runs and passes the parsed, typed values in:

```ts
router.post(
  '/echo/:slug',
  validate(
    { params: paramsSchema, query: querySchema, body: bodySchema },
    ({ params, query, body }, req, res) => {
      // body is z.output<typeof bodySchema>: defaults, trimming and transforms applied
    },
  ),
);
```

- All failing parts are reported together as one `VALIDATION_ERROR`.
- Issue details contain `location`, `path`, `message`, `code`; never the submitted value.
- Zod objects strip unknown keys by default, so extra fields never reach handlers.

The `examples` module (`POST /api/v1/examples/echo/:slug`, `GET /api/v1/examples/failure`)
demonstrates this and is mounted only outside production.

## Environment configuration

`config/env.ts` is the only file that reads `process.env`. It loads `server/.env` when
present (not in tests) and validates with Zod at startup; invalid configuration stops the
process with a list such as `PORT: Too big: expected number to be <=65535`. Messages name the
variable and rule, **never the value**.

| Variable               | Default                 | Notes                                                   |
| ---------------------- | ----------------------- | ------------------------------------------------------- |
| `NODE_ENV`             | `development`           | `development` \| `test` \| `production`                 |
| `PORT`                 | `4000`                  | 1–65535                                                 |
| `CLIENT_URL`           | `http://localhost:5173` | Exact CORS origin (http/https URL)                      |
| `LOG_LEVEL`            | by environment          | debug (dev), info (prod), silent (test)                 |
| `TRUST_PROXY`          | `0`                     | Proxy hops to trust for client IP; 1 behind a single LB |
| `RATE_LIMIT_WINDOW_MS` | `900000` (15 min)       | ≥ 1000                                                  |
| `RATE_LIMIT_MAX`       | `300`                   | Requests per IP per window                              |
| `SHUTDOWN_TIMEOUT_MS`  | `10000`                 | Grace period for in-flight requests                     |

MongoDB and Redis: `MONGODB_URI`, `DATABASE_NAME`, `MONGODB_*` timeouts/pool/retries,
`REDIS_URL`, `REDIS_REQUIRED`, `REDIS_*` timeouts/retries. In development the URIs default to
the Docker Compose services; in production both URIs are **required**. Details:
[docs/infrastructure.md](../docs/infrastructure.md#configuration).

Optional until their modules arrive, validated only if set (an empty `KEY=` counts as unset):
`JWT_*_SECRET` (≥ 32 chars), `RAZORPAY_*`, `CLOUDINARY_*`, `RESEND_API_KEY`.

## Security and CORS

- Helmet with a deny-all CSP (the API serves no HTML), `X-Frame-Options: DENY`,
  `Referrer-Policy: no-referrer`, HSTS, `nosniff`; `X-Powered-By` disabled. Same in every
  environment.
- CORS allows exactly `CLIENT_URL` with credentials (for the future HTTP-only refresh
  cookie). Never `*`. Methods: GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS. Request headers:
  `Content-Type`, `Authorization`, `X-Requested-With`, `X-Request-Id`. Exposed: `X-Request-Id`, `RateLimit`,
  `RateLimit-Policy`, `Retry-After`. Requests from any other `Origin` get a 403.
  Requests without an `Origin` (curl, server-to-server, probes) are not CORS requests and are
  allowed.
- `trust proxy` is set to an explicit hop count (`TRUST_PROXY`), never `true`.
- Authentication, cookies and CSRF protection: see [docs/authentication.md](../docs/authentication.md).

## Request IDs

Each request gets an ID, returned as `X-Request-Id` and in `meta.requestId`, and attached to
every log line for that request. An incoming `X-Request-Id` is reused only if it is 8–128
characters of `A-Z a-z 0-9 . _ : = -` (e.g. a load balancer's UUID or trace ID); anything else
is replaced with a new `crypto.randomUUID()`.

## Logging policy

- One Pino logger (`infrastructure/logging/logger.ts`); no `console.*` in application code.
- Development: pretty, colourised output. Production/test: JSON lines with ISO timestamp,
  `service` and `env`.
- Inside a request use `req.log`, which adds the request ID automatically.
- Each request logs exactly one line: ID, method, path (query string dropped), status,
  duration, user agent and, on failure, `errorCode` (plus `err` for unexpected errors).
  Level: `info` for 2xx/3xx, `warn` for 4xx, `error` for 5xx.
- Never logged: request bodies, query strings, cookies, `Authorization`, `Set-Cookie`.
  Redaction also censors `password`, `token`, `accessToken`, `refreshToken`, `secret`,
  `apiKey`, `cardNumber`, `cvv` fields in logged objects.

## Health and readiness

| Endpoint             | Meaning                                         | Status codes |
| -------------------- | ----------------------------------------------- | ------------ |
| `GET /api/v1/health` | Liveness: the process is up and serving HTTP    | 200          |
| `GET /api/v1/ready`  | Readiness: this instance should receive traffic | 200 / 503    |

`/ready` pings MongoDB and Redis and returns `not_ready` (503) when shutdown has started or
any **critical** dependency is down (MongoDB always; Redis unless `REDIS_REQUIRED=false`).
`/health` never touches infrastructure. Error texts in `dependencies` are fixed safe
messages, never driver errors or hosts. Checks are registered with:

```ts
lifecycle.registerReadinessCheck({
  name: 'mongodb',
  critical: true,
  timeoutMs: 1500,
  check: () => mongo.ping(),
});
lifecycle.registerShutdownHook({ name: 'mongodb', run: () => mongo.disconnect() });
```

Both probes skip rate limiting and stay available during shutdown.

## Server lifecycle

On `SIGTERM`/`SIGINT` (also on an uncaught exception or unhandled rejection, with exit code 1):

1. Shutdown is marked (a second signal is ignored); `/ready` starts returning 503.
2. `server.close()` stops accepting connections; idle keep-alive sockets are closed.
   New requests arriving on open connections get 503 `SERVICE_SHUTTING_DOWN`.
3. In-flight requests finish, up to `SHUTDOWN_TIMEOUT_MS`; after that, remaining
   connections are destroyed and the process exits with code 1.
4. Shutdown hooks run in reverse registration order: Redis `QUIT`, then MongoDB `close()`
   (future queue producers close before both).
5. The process exits by itself once everything is closed, so buffered logs are flushed.

Startup connects MongoDB (bounded retries) and Redis before listening. Startup failures
(database unavailable, required Redis unavailable, port in use) are logged as `fatal`,
already-opened connections are closed, and the process exits with code 1.

## Rate limiting: known limitations

The baseline limiter (`express-rate-limit`, 300 requests / 15 min per IP by default) uses an
**in-memory store**:

- Counters are per process. With N instances a client effectively gets N × the limit, and
  counters reset on every restart or deploy.
- Limits are keyed by client IP, which requires a correct `TRUST_PROXY` in production;
  otherwise every client shares the proxy's IP.
- Stricter per-route limits (login, OTP, checkout) are not defined yet.

`createRateLimiter` accepts a `store`, so a Redis store (e.g. `rate-limit-redis`) can be
plugged in using the Module 03 Redis client without changing callers (not done yet).

## Deferred on purpose

| Concern                                   | Arrives in                |
| ----------------------------------------- | ------------------------- |
| Redis-backed rate limits, caching         | Later modules             |
| BullMQ queues and worker process          | Notifications/jobs module |
| Organization roles and permissions (RBAC) | Module 08                 |
| Razorpay, Cloudinary, Resend              | Their respective modules  |
| Business modules (events, bookings, …)    | Later modules             |
