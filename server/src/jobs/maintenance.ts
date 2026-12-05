import { Queue, Worker } from 'bullmq';
import type { Logger } from 'pino';

import type { RedisConfig } from '../config/infrastructure.config.js';
import {
  buildQueueConnectionOptions,
  buildQueueOptions,
  QUEUE_PREFIX,
} from '../infrastructure/queue/queue.config.js';
import type { Services } from '../services.js';

/**
 * Periodic, idempotent maintenance sweeps (cleanup and reconciliation).
 *
 * Every task is safe to run repeatedly and concurrently: it claims work in
 * MongoDB with conditional updates, so BullMQ retries, duplicate schedules,
 * a second worker or a crash mid-run never double-apply anything. Tasks are
 * also the recovery path for missed one-off jobs (e.g. a reservation-expiry
 * job lost while Redis was down).
 */
export interface MaintenanceTask {
  name: string;
  intervalMs: number;
  run: (now: Date) => Promise<unknown>;
}

export const MAINTENANCE_QUEUE = 'maintenance';

export function buildMaintenanceTasks(services: Services): MaintenanceTask[] {
  return [
    {
      name: 'media-cleanup',
      intervalMs: 5 * 60_000,
      run: (now) => services.mediaCleanup.processDue(50, now),
    },
    ...services.maintenanceTasks,
  ];
}

/** Worker side: runs the task named by the job. A thrown error lets BullMQ retry. */
export function createMaintenanceWorker(
  redis: Pick<RedisConfig, 'url' | 'connectTimeoutMs'>,
  tasks: readonly MaintenanceTask[],
  logger: Logger,
): Worker {
  const log = logger.child({ component: 'maintenance' });
  const byName = new Map(tasks.map((task) => [task.name, task]));
  const worker = new Worker(
    MAINTENANCE_QUEUE,
    async (job) => {
      const task = byName.get(job.name);
      if (!task) {
        log.warn({ job: job.name }, 'Unknown maintenance job');
        return null;
      }
      const result = await task.run(new Date());
      log.debug({ task: task.name, result }, 'Maintenance task finished');
      return result;
    },
    {
      connection: buildQueueConnectionOptions(redis, 'worker'),
      prefix: QUEUE_PREFIX,
      concurrency: 2,
    },
  );
  worker.on('failed', (job, err) => log.warn({ job: job?.name, err }, 'Maintenance task failed'));
  worker.on('error', (err) => log.error({ err }, 'Maintenance worker error'));
  return worker;
}

/** Registers (idempotently) one repeatable schedule per task. */
export async function scheduleMaintenance(
  redis: Pick<RedisConfig, 'url' | 'connectTimeoutMs'>,
  tasks: readonly MaintenanceTask[],
): Promise<Queue> {
  const queue = new Queue(MAINTENANCE_QUEUE, buildQueueOptions(redis));
  for (const task of tasks) {
    await queue.upsertJobScheduler(
      task.name,
      { every: task.intervalMs },
      { name: task.name, opts: { attempts: 1, removeOnComplete: 100, removeOnFail: 500 } },
    );
  }
  return queue;
}

/**
 * Fallback when Redis is unavailable (local development): runs the same tasks
 * on timers inside the process. Overlapping runs of one task are skipped.
 */
export class InProcessMaintenance {
  private timers: NodeJS.Timeout[] = [];
  private readonly running = new Set<string>();

  constructor(
    private readonly tasks: readonly MaintenanceTask[],
    private readonly logger: Logger,
  ) {}

  start(): void {
    for (const task of this.tasks) {
      const timer = setInterval(() => void this.runOnce(task), task.intervalMs);
      timer.unref();
      this.timers.push(timer);
    }
    this.logger.warn(
      { tasks: this.tasks.map((t) => t.name) },
      'Redis unavailable: running maintenance tasks in-process',
    );
  }

  async runOnce(task: MaintenanceTask): Promise<void> {
    if (this.running.has(task.name)) return;
    this.running.add(task.name);
    try {
      await task.run(new Date());
    } catch (err) {
      this.logger.warn({ err, task: task.name }, 'Maintenance task failed');
    } finally {
      this.running.delete(task.name);
    }
  }

  stop(): void {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
  }
}
