import { Queue, Worker } from 'bullmq';
import type { Logger } from 'pino';

import type { RedisConfig } from '../../config/infrastructure.config.js';
import {
  buildQueueConnectionOptions,
  buildQueueOptions,
  QUEUE_PREFIX,
} from '../../infrastructure/queue/queue.config.js';

export const RESERVATION_QUEUE = 'reservations';

/**
 * Schedules the expiry of a reservation group. Scheduling is best-effort:
 * correctness never depends on it, because the `reservation-expiry` sweep
 * expires anything overdue, and expiry itself is idempotent.
 */
export interface ExpiryScheduler {
  schedule(groupId: string, expiresAt: Date): Promise<void>;
  close(): Promise<void>;
}

/** Used when Redis is unavailable: the periodic sweep does the work. */
export class SweepOnlyScheduler implements ExpiryScheduler {
  schedule(): Promise<void> {
    return Promise.resolve();
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

/** BullMQ delayed job per group. The job id dedupes repeated scheduling. */
export class BullMqExpiryScheduler implements ExpiryScheduler {
  private readonly queue: Queue;

  constructor(
    redis: Pick<RedisConfig, 'url' | 'connectTimeoutMs'>,
    private readonly logger: Logger,
  ) {
    this.queue = new Queue(RESERVATION_QUEUE, buildQueueOptions(redis));
  }

  async schedule(groupId: string, expiresAt: Date): Promise<void> {
    try {
      await this.queue.add(
        'expire',
        { groupId },
        {
          jobId: `expire-${groupId}`,
          // A little after the deadline so the job never runs early.
          delay: Math.max(0, expiresAt.getTime() - Date.now()) + 1_000,
          attempts: 5,
          backoff: { type: 'exponential', delay: 2_000 },
          removeOnComplete: { age: 3_600, count: 10_000 },
          removeOnFail: { age: 7 * 86_400 },
        },
      );
    } catch (err) {
      // Redis hiccup: the sweep will still expire the group on time (± its interval).
      this.logger.warn(
        { err, groupId },
        'Could not schedule reservation expiry; relying on the sweep',
      );
    }
  }

  close(): Promise<void> {
    return this.queue.close();
  }
}

/** Worker side: expires the group (idempotent; a no-op if already confirmed/cancelled/expired). */
export function createReservationExpiryWorker(
  redis: Pick<RedisConfig, 'url' | 'connectTimeoutMs'>,
  expireGroup: (groupId: string) => Promise<unknown>,
  logger: Logger,
): Worker<{ groupId: string }> {
  const log = logger.child({ component: 'reservation-expiry' });
  const worker = new Worker<{ groupId: string }>(
    RESERVATION_QUEUE,
    async (job) => {
      const result = await expireGroup(job.data.groupId);
      log.debug({ groupId: job.data.groupId, result }, 'Reservation expiry job processed');
      return result;
    },
    {
      connection: buildQueueConnectionOptions(redis, 'worker'),
      prefix: QUEUE_PREFIX,
      concurrency: 10,
    },
  );
  worker.on('failed', (job, err) =>
    log.warn({ groupId: job?.data.groupId, err }, 'Reservation expiry attempt failed'),
  );
  worker.on('error', (err) => log.error({ err }, 'Reservation worker error'));
  return worker;
}
