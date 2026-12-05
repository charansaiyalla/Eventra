import type { DefaultJobOptions, QueueOptions, RedisOptions } from 'bullmq';

import type { RedisConfig } from '../../config/infrastructure.config.js';

/**
 * BullMQ connection and job defaults. No queues or workers exist yet.
 *
 * Connection ownership (per BullMQ's documentation):
 * - BullMQ gets its OWN connections, never the API's RedisConnection client:
 *   that client uses `keyPrefix` (BullMQ forbids it) and `maxRetriesPerRequest: 1`
 *   (BullMQ workers require `null`).
 * - Passing connection *options* lets each Queue/Worker/QueueEvents create and
 *   own its connections; Workers additionally open blocking connections that
 *   can never be shared.
 * - Whoever creates a Queue/Worker must `close()` it on shutdown (register a
 *   lifecycle shutdown hook). API processes create producers (Queue) only;
 *   Workers run in a separate worker process (src/jobs), not in the API.
 */

/** Namespace for every BullMQ key: `eventra-queue:<queue>:...`. */
export const QUEUE_PREFIX = 'eventra-queue';

export type QueueConnectionRole = 'producer' | 'worker';

export function buildQueueConnectionOptions(
  config: Pick<RedisConfig, 'url' | 'connectTimeoutMs'>,
  role: QueueConnectionRole,
): RedisOptions {
  return {
    // ioredis parses credentials, database number and rediss:// (TLS) from the URL.
    url: config.url,
    connectTimeout: config.connectTimeoutMs,
    // Required by BullMQ for blocking commands; harmless for producers.
    maxRetriesPerRequest: null,
    // Producers in the API fail fast when Redis is down rather than buffer
    // jobs in memory; workers wait for Redis to come back.
    enableOfflineQueue: role === 'worker',
  };
}

/** Retries with backoff and bounded retention for completed/failed jobs. */
export const DEFAULT_JOB_OPTIONS: DefaultJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
  removeOnFail: { age: 7 * 24 * 60 * 60 },
};

/** Options for a producer-side Queue created in the API process. */
export function buildQueueOptions(
  config: Pick<RedisConfig, 'url' | 'connectTimeoutMs'>,
): QueueOptions {
  return {
    connection: buildQueueConnectionOptions(config, 'producer'),
    prefix: QUEUE_PREFIX,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  };
}
