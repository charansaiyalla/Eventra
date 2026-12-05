/**
 * Background worker process (BullMQ). Runs separately from the API:
 *   pnpm --filter @eventra/server dev:worker   /   node dist/worker.js
 */
import { appConfig } from './config/app.config.js';
import { loadInfrastructureConfig } from './config/infrastructure.config.js';
import { createEmailTransport } from './infrastructure/email/create-email.js';
import { logger } from './infrastructure/logging/logger.js';
import { createEmailWorker } from './jobs/email.worker.js';

const infrastructure = loadInfrastructureConfig();
const transport = createEmailTransport(appConfig, logger);
const workers = [createEmailWorker(infrastructure.redis, transport, logger)];

logger.info({ workers: workers.map((w) => w.name), transport: transport.name }, 'Worker started');

let stopping = false;
async function stop(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'Worker shutting down; finishing active jobs');
  // close() waits for jobs in progress, then releases the Redis connections.
  await Promise.allSettled(workers.map((worker) => worker.close()));
  logger.info('Worker stopped');
}

process.once('SIGINT', () => void stop('SIGINT'));
process.once('SIGTERM', () => void stop('SIGTERM'));
