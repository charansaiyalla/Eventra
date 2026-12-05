# Eventra infrastructure: MongoDB, Redis, BullMQ

How the API connects to its stateful dependencies, how to run them locally, and the
conventions future modules must follow. Code lives in `server/src/infrastructure/`.

## Local prerequisites

- Node.js `>= 22.12` and pnpm `10.x`
- Docker Desktop (or Docker Engine) with Compose v2: `docker compose version`

Nothing else is needed: MongoDB and Redis run in containers. A MongoDB installed directly
on the machine can stay; Compose uses port **27018** so it does not collide with `27017`.

## Docker Compose

`docker-compose.yml` (repository root) runs only stateful services; the API and client run
on the host with `pnpm dev`.

| Service | Image              | Host address      | Volume(s)                    | Health check                                            |
| ------- | ------------------ | ----------------- | ---------------------------- | ------------------------------------------------------- |
| `mongo` | `mongo:8.0`        | `127.0.0.1:27018` | `mongo-data`, `mongo-config` | initiates replica set, then requires a writable PRIMARY |
| `redis` | `redis:7.4-alpine` | `127.0.0.1:6379`  | `redis-data` (AOF enabled)   | `redis-cli ping`                                        |

Both use `restart: unless-stopped` and the internal `eventra-internal` network. Ports are
bound to `127.0.0.1`, so the services are not reachable from other machines; they have no
credentials because they are local-only. Redis runs with `maxmemory-policy noeviction`,
which BullMQ requires.

```bash
pnpm infra:up              # docker compose up -d --wait  (returns when both are healthy)
docker compose ps          # status and health
docker compose logs -f mongo
pnpm infra:down            # docker compose down          (data kept in volumes)
docker compose down -v     # stop and DELETE local data
```

Ports and the replica set name can be overridden in a root `.env` (see `.env.example`).

### MongoDB replica set

Multi-document transactions require a replica set, so local development uses a
**single-node replica set** (`rs0`), never a standalone server.

- mongod starts with `--replSet rs0` and listens on the same port inside and outside the
  container (27018). The single member is registered as `127.0.0.1:27018`, an address that
  works both inside the container and from the host, so drivers can use normal replica set
  discovery.
- Initialization is part of the health check: on each check it runs `rs.initiate()` if the
  set is not initialized yet (idempotent), then reports healthy **only when the node is a
  writable PRIMARY**. `docker compose up --wait` therefore returns only once transactions
  work.
- Local URI: `mongodb://127.0.0.1:27018/?replicaSet=rs0` (the development default).

## Configuration

All variables are validated once in `server/src/config/env.ts` and mapped to typed
settings in `config/infrastructure.config.ts`. Full list: `server/.env.example`.

| Variable                              | Default (development)                       | Notes                                                                       |
| ------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------- |
| `MONGODB_URI`                         | `mongodb://127.0.0.1:27018/?replicaSet=rs0` | `mongodb://` or `mongodb+srv://`. **Required in production** (no fallback). |
| `DATABASE_NAME`                       | `eventra`                                   | Overrides any database in the URI.                                          |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | `5000`                                      | How long one attempt waits for a usable server.                             |
| `MONGODB_CONNECT_TIMEOUT_MS`          | `10000`                                     | TCP connect timeout.                                                        |
| `MONGODB_MAX_POOL_SIZE`               | `20`                                        | Connections per API instance.                                               |
| `MONGODB_STARTUP_RETRIES`             | `5`                                         | Extra startup attempts (backoff 0.5 s, 1 s, 2 s, 4 s, 8 s, ±20 % jitter).   |
| `REDIS_URL`                           | `redis://127.0.0.1:6379`                    | `redis://` or `rediss://` (TLS). **Required in production.**                |
| `REDIS_REQUIRED`                      | `true`                                      | See "Required vs optional Redis".                                           |
| `REDIS_CONNECT_TIMEOUT_MS`            | `5000`                                      |                                                                             |
| `REDIS_MAX_RECONNECT_ATTEMPTS`        | `20`                                        | After a lost connection; then the client gives up.                          |

In `test`, no URI is required: HTTP tests never connect to infrastructure.

**Production (Atlas):** use the `mongodb+srv://` URI from Atlas with a dedicated database
user, set `DATABASE_NAME`, allow-list the API's egress IPs, and keep the URI in the
platform's secret store. Use `rediss://` for managed Redis.

Logs never contain credentials: connection strings are reduced to scheme + hosts
(`mongodb+srv://cluster0.ab1cd.mongodb.net`) before logging.

## MongoDB connection (`database/mongo.connection.ts`)

`MongoDatabase` owns Mongoose's default connection (the one `mongoose.model()` uses):

- `connect()`: connects once; concurrent or repeated calls share one attempt. On failure it
  retries with bounded exponential backoff, then throws `DependencyUnavailableError`
  ("MongoDB is unavailable after N connection attempt(s)"), and the API does not start.
- Options: `dbName`, `appName: eventra-api`, timeouts and pool size from env,
  `retryWrites`/`retryReads`, `writeConcern: majority`.
- Events: `connected`, `reconnected`, `disconnected` (warning unless shutting down), `error`.
  After startup the driver keeps monitoring and reconnects by itself; `/ready` reports the
  outage meanwhile.
- `status`: `disconnected | connecting | connected | disconnecting`; `ping()` for readiness;
  `disconnect()` waits for in-flight operations, then closes the pool.

### Mongoose conventions (`database/mongoose.config.ts`)

Applied globally before any model compiles:

| Setting                                             | Why                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `strict: true`                                      | Unknown fields are dropped on write.                                                  |
| `strictQuery: 'throw'`                              | Unknown fields in filters throw; a typo can't turn `find({ emial })` into `find({})`. |
| undefined-filter guard (plugin)                     | `findOne({ email: undefined })` throws instead of matching any document.              |
| `autoIndex`, `autoCreate`, `autoSearchIndex: false` | No implicit index or collection builds; see "Indexes".                                |
| `bufferCommands: false`                             | Fail fast while disconnected instead of queueing in memory.                           |
| `runValidators: true`                               | Schema validators also run on updates.                                                |
| `maxTimeMS: 15000`                                  | Server-side limit for queries.                                                        |
| `transactionAsyncLocalStorage: true`                | Operations inside `runInTransaction` use its session automatically.                   |

Every schema uses `baseSchemaOptions` (timestamps, strict, JSON with `id` and without `_id`
/ `__v`):

```ts
import { Schema, model } from 'mongoose';
import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

const venueSchema = new Schema({ name: { type: String, required: true } }, baseSchemaOptions);
venueSchema.index({ name: 1 }, { name: 'name_1' });
export const VenueModel = model('Venue', venueSchema);
```

Business collections are created by their own modules; Module 03 defines none. The only
model here, `InfrastructureProbe`, lives in `server/tests/` and in a separate test database.

## Transactions (`database/transaction.ts`)

```ts
import { runInTransaction } from '../../infrastructure/database/transaction.js';

const booking = await runInTransaction(async (session) => {
  await InventoryModel.updateOne(
    { _id: tierId, available: { $gte: qty } },
    { $inc: { available: -qty } },
    { session },
  ).orFail();
  const [created] = await BookingModel.create([{ tierId, qty, status: 'reserved' }], { session });
  return created;
});
// Only now call external services (Razorpay, email, ...).
```

- **Commit** when the callback resolves; **abort** and rethrow the original error when it
  throws. The session is **always ended**.
- **Retries** (driver `withTransaction` via Mongoose `connection.transaction()`): the whole
  callback is retried on `TransientTransactionError` (e.g. write conflicts, failover) and the
  commit is retried on `UnknownTransactionCommitResult`, for up to 120 s. Document state is
  reset between attempts.
- Defaults: `readConcern: snapshot`, `writeConcern: majority`, `readPreference: primary`,
  `maxCommitTimeMS: 10000`; override per call with `transactionOptions`.

Boundaries:

1. The callback may run more than once: keep it idempotent and free of side effects outside
   MongoDB. **Never call payment, email or HTTP APIs inside it.**
2. Keep transactions short (well under MongoDB's 60 s transaction lifetime) and small.
3. Use them only when several documents must change together; single-document writes are
   already atomic. Nothing is wrapped in a transaction automatically.
4. Create collections (via `pnpm db:indexes apply`) before using them in transactions.

## Indexes

Automatic index builds are disabled everywhere. Indexes are declared on schemas
(`schema.index(...)`, always with an explicit `name`) and applied deliberately:

```bash
pnpm db:indexes              # inspect: missing / extra indexes per model; exit code 1 on drift
pnpm db:indexes apply        # create missing collections and indexes (idempotent)
pnpm db:indexes apply --drop-extra   # also drop indexes not declared on the schema
```

The command manages the models listed in
`server/src/infrastructure/database/indexes/index-registry.ts` (empty today).

Introducing indexes in a future module:

1. Declare them on the schema with a stable `name`.
2. Add the model to `indexedModels` in `index-registry.ts`.
3. Run `pnpm db:indexes` (shows them as missing), then `pnpm db:indexes apply` locally.
4. In each deployment, run `pnpm db:indexes apply` **before** rolling out code that depends on
   the index (a release step), and `pnpm db:indexes` in CI/monitoring to detect drift.
5. To change an index: add the new one under a new name, deploy, then remove the old
   declaration and run `apply --drop-extra`. Undeclared indexes are never dropped
   implicitly.

## Redis (`redis/redis.connection.ts`)

`RedisConnection` owns the API's single general-purpose ioredis client
(`infrastructure.redis.client`), for later caching, rate limits and locks:

- Created with `lazyConnect`; `connect()` opens it and verifies with `PING`.
- `keyPrefix: "eventra:"` on every key.
- `enableOfflineQueue: false` and `maxRetriesPerRequest: 1`: commands fail fast during an
  outage instead of piling up in memory.
- Reconnect: capped exponential backoff (100 ms … 5 s), at most
  `REDIS_MAX_RECONNECT_ATTEMPTS` times; after that the client stops (`status: closed`) and an
  orchestrator should restart the instance (readiness stays 503 when Redis is required).
- Repeated identical errors are logged once.
- `status`: `disconnected | connecting | connected | reconnecting | closed`.

### Required vs optional Redis

| `REDIS_REQUIRED` | Startup without Redis  | `/ready` while Redis is down                         |
| ---------------- | ---------------------- | ---------------------------------------------------- |
| `true` (default) | API refuses to start   | 503 `not_ready`                                      |
| `false`          | Starts, logs a warning | 200 `ready`, `redis.status: down`, `critical: false` |

## BullMQ preparation (`queue/queue.config.ts`)

No queues or workers exist yet. The module defines:

- `buildQueueConnectionOptions(config, 'producer' | 'worker')`: options (not a client) with
  `maxRetriesPerRequest: null` (BullMQ requirement) and no `keyPrefix` (BullMQ forbids it;
  it uses `prefix: "eventra-queue"` instead). Producers fail fast (`enableOfflineQueue:
false`); workers wait for Redis.
- `DEFAULT_JOB_OPTIONS`: 3 attempts, exponential backoff from 5 s, completed jobs kept 24 h
  (max 1000), failed jobs 7 days.
- `buildQueueOptions(config)`: producer `QueueOptions` with the above.

Connection ownership and shutdown:

- BullMQ never reuses the API's `RedisConnection` client (incompatible options). Each
  `Queue`/`Worker` creates and owns its connections from the options; Workers also open
  blocking connections, which can never be shared.
- The **API process** may create `Queue` producers; each must register a lifecycle shutdown
  hook calling `queue.close()` (registered after infrastructure, so it closes first).
- **Workers** will run in a separate process (`server/src/jobs/`), with their own startup and
  `worker.close()` on SIGTERM. Never start workers inside the API.

## Health checks

| Endpoint             | Meaning                                                                                                                      | Touches infrastructure?   |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `GET /api/v1/health` | Liveness: the process serves HTTP. Always 200 while running, **even if MongoDB/Redis are down** (restarting would not help). | No                        |
| `GET /api/v1/ready`  | Readiness: should this instance get traffic?                                                                                 | One `ping` per dependency |

`/ready` runs registered checks in parallel with timeouts (MongoDB 1.5 s, Redis 1 s):

```json
{
  "success": true,
  "message": "Eventra API is not ready",
  "data": {
    "status": "not_ready",
    "application": { "acceptingRequests": true },
    "dependencies": {
      "mongodb": { "status": "up", "critical": true, "responseTimeMs": 2 },
      "redis": {
        "status": "down",
        "critical": true,
        "responseTimeMs": 0,
        "error": "Redis is reconnecting"
      }
    },
    "timestamp": "2026-12-05T16:00:00.000Z"
  },
  "meta": { "requestId": "…" }
}
```

- 200 `ready` when accepting requests and every **critical** dependency is up; otherwise 503.
- Error texts are fixed, safe messages ("MongoDB is disconnected", "timed out after
  1500ms"); driver errors, hosts and URIs are never included (unknown errors show
  "check failed").
- A `ping` is the cheapest possible round trip; no documents or keys are read. Configure
  orchestrator probe intervals of 5 s or more.

## Startup and shutdown

Startup (`server.ts`): register readiness checks and shutdown hooks → connect MongoDB
(with retries) → connect Redis → listen. If a required dependency is unavailable, startup
fails with exit code 1 and anything already opened is closed.

Shutdown (SIGTERM/SIGINT): `/ready` turns 503 → HTTP server stops accepting and drains
in-flight requests (`SHUTDOWN_TIMEOUT_MS`) → hooks run in reverse order: **Redis `QUIT`,
then MongoDB `close()`** (future queue producers before both) → the process exits once all
handles are closed.

## Integration tests

```bash
pnpm infra:up          # MongoDB replica set + Redis must be running
pnpm test:infra        # server/tests/infrastructure (Vitest project "infra")
pnpm test              # unit + HTTP tests; needs no infrastructure
```

- A global setup waits up to 60 s for a **writable PRIMARY of a replica set** (it refuses a
  standalone server) and for Redis `PING`.
- Tests use the database `eventra_infra_test*` and Redis logical DB `15` with prefix
  `eventra-test:`, never development data, and drop/close everything afterwards.
- Override targets with `TEST_MONGODB_URI` / `TEST_REDIS_URL`.
- Covered: connection success/failure/retries/state, schema conventions, transaction
  commit/rollback/transient retry/session cleanup, index inspect/apply/drift, Redis
  set/get/delete/failure/bounded reconnect/disconnect, BullMQ enqueue with the shared
  options, readiness with all/partial infrastructure, shutdown hooks.

## Troubleshooting

| Symptom                                                                  | Cause / fix                                                                                                                                                                  |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API exits: `MongoDB is unavailable after 6 connection attempt(s)`        | Compose not running (`pnpm infra:up`), wrong `MONGODB_URI`, or Atlas IP allow-list.                                                                                          |
| `Server selection timed out` mentioning `127.0.0.1:27017`                | URI points at a local standalone MongoDB; use port 27018 and `?replicaSet=rs0`.                                                                                              |
| `Transaction numbers are only allowed on a replica set member or mongos` | Connected to a standalone server. Use the Compose replica set.                                                                                                               |
| `docker compose up --wait` times out on `mongo`                          | First start initializes the set; check `docker compose logs mongo`. After changing `MONGO_PORT`, run `docker compose down -v` (the stored member address includes the port). |
| `port is already allocated`                                              | Another service uses 27018/6379; set `MONGO_PORT`/`REDIS_PORT` in root `.env` and update `server/.env`.                                                                      |
| `Redis is unavailable` at startup                                        | Redis not running or wrong `REDIS_URL`; or set `REDIS_REQUIRED=false` for work that doesn't need Redis.                                                                      |
| `/ready` 503 with `redis: reconnecting/closed`                           | Redis was lost; after `REDIS_MAX_RECONNECT_ATTEMPTS` the client stops and the instance should be restarted.                                                                  |
| `Refusing to query … filter value at "x" is undefined`                   | A query filter received `undefined` (usually a missing parameter). Validate input before querying.                                                                           |
| `Path "x" is not in schema, strictQuery is 'throw'`                      | Filter uses a field the schema doesn't declare (typo or missing schema field).                                                                                               |
| `pnpm test:infra` fails in global setup                                  | Services not running or not healthy yet: `docker compose ps`.                                                                                                                |
