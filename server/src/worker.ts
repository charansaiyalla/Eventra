/**
 * Background worker process (BullMQ). Runs separately from the API:
 *   pnpm --filter @eventra/server dev:worker   /   node dist/worker.js
 *
 * Queues: `email` (delivery with retries) and `maintenance` (repeatable,
 * idempotent cleanup / reconciliation sweeps; see jobs/maintenance.ts).
 * The worker needs MongoDB and Redis.
 */
import { createServer, type Server } from 'node:http';

import type { Queue, Worker } from 'bullmq';

import { appConfig } from './config/app.config.js';
import { loadInfrastructureConfig } from './config/infrastructure.config.js';
import { createEmailTransport } from './infrastructure/email/create-email.js';
import { Infrastructure } from './infrastructure/infrastructure.js';
import { logger } from './infrastructure/logging/logger.js';
import { createEmailWorker } from './jobs/email.worker.js';
import {
  buildMaintenanceTasks,
  createMaintenanceWorker,
  scheduleMaintenance,
} from './jobs/maintenance.js';
import { createServices } from './services.js';

const infrastructureConfig = loadInfrastructureConfig();
const infrastructure = new Infrastructure(infrastructureConfig, logger);
const workers: Worker[] = [];
const queues: Queue[] = [];
let healthServer: Server | null = null;

/**
 * Optional liveness endpoint for hosts that probe workers over HTTP
 * (WORKER_HEALTH_PORT). Not public: bind it to the private network only.
 * 200 when MongoDB and Redis are connected and every BullMQ worker runs.
 */
function startHealthServer(port: number): void {
  healthServer = createServer((req, res) => {
    const healthy =
      infrastructure.mongo.isConnected &&
      infrastructure.redis.isConnected &&
      workers.length > 0 &&
      workers.every((w) => w.isRunning());
    res.writeHead(req.url === '/health' ? (healthy ? 200 : 503) : 404, {
      'content-type': 'application/json',
    });
    res.end(
      JSON.stringify({
        status: healthy ? 'ok' : 'unhealthy',
        mongo: infrastructure.mongo.isConnected,
        redis: infrastructure.redis.isConnected,
        workers: workers.map((w) => ({ name: w.name, running: w.isRunning() })),
      }),
    );
  });
  healthServer.listen(port, () => logger.info({ port }, 'Worker health endpoint listening'));
}

async function start(): Promise<void> {
  await infrastructure.connect();
  const transport = createEmailTransport(appConfig, logger);
  const services = createServices(appConfig);
  const tasks = buildMaintenanceTasks(services);

  workers.push(createEmailWorker(infrastructureConfig.redis, transport, logger));
  workers.push(createMaintenanceWorker(infrastructureConfig.redis, tasks, logger));
  workers.push(...services.workers.map((create) => create(infrastructureConfig.redis, logger)));
  queues.push(await scheduleMaintenance(infrastructureConfig.redis, tasks));

  const healthPort = Number(process.env.WORKER_HEALTH_PORT ?? 0);
  if (healthPort > 0) startHealthServer(healthPort);

  logger.info(
    {
      workers: workers.map((w) => w.name),
      tasks: tasks.map((t) => t.name),
      transport: transport.name,
    },
    'Worker started',
  );
}

let stopping = false;
async function stop(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'Worker shutting down; finishing active jobs');
  // close() waits for jobs in progress, then releases the Redis connections.
  healthServer?.close();
  await Promise.allSettled([...workers.map((w) => w.close()), ...queues.map((q) => q.close())]);
  await Promise.allSettled([infrastructure.redis.disconnect(), infrastructure.mongo.disconnect()]);
  logger.info('Worker stopped');
}

process.once('SIGINT', () => void stop('SIGINT'));
process.once('SIGTERM', () => void stop('SIGTERM'));

start().catch((err: unknown) => {
  logger.fatal({ err }, 'Worker failed to start');
  process.exitCode = 1;
  void stop('startup failure');
});
