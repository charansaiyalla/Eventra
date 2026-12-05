/**
 * Background worker process (BullMQ). Runs separately from the API:
 *   pnpm --filter @eventra/server dev:worker   /   node dist/worker.js
 *
 * Queues: `email` (delivery with retries) and `maintenance` (repeatable,
 * idempotent cleanup / reconciliation sweeps; see jobs/maintenance.ts).
 * The worker needs MongoDB and Redis.
 */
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

async function start(): Promise<void> {
  await infrastructure.connect();
  const transport = createEmailTransport(appConfig, logger);
  const services = createServices(appConfig);
  const tasks = buildMaintenanceTasks(services);

  workers.push(createEmailWorker(infrastructureConfig.redis, transport, logger));
  workers.push(createMaintenanceWorker(infrastructureConfig.redis, tasks, logger));
  workers.push(...services.workers.map((create) => create(infrastructureConfig.redis, logger)));
  queues.push(await scheduleMaintenance(infrastructureConfig.redis, tasks));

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
