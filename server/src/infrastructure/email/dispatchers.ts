import { Queue } from 'bullmq';
import type { Logger } from 'pino';

import type { RedisConfig } from '../../config/infrastructure.config.js';
import { buildQueueOptions } from '../queue/queue.config.js';

import type { EmailDispatcher, EmailMessage, EmailTransport } from './email.types.js';

export const EMAIL_QUEUE = 'email';
export const EMAIL_JOB = 'send';

/** Sends immediately, in-process. Failures are logged, never thrown. */
export class DirectEmailDispatcher implements EmailDispatcher {
  constructor(
    private readonly transport: EmailTransport,
    private readonly logger: Logger,
  ) {}

  async dispatch(message: EmailMessage): Promise<void> {
    try {
      await this.transport.send(message);
    } catch (err) {
      this.logger.error(
        { err, category: message.category, transport: this.transport.name },
        'Email delivery failed',
      );
    }
  }
}

/**
 * Enqueues emails on BullMQ; the worker process sends them with retries and
 * exponential backoff. The job ID is the idempotency key, so dispatching the
 * same logical email twice never creates a second job.
 * If the queue itself is unreachable, falls back to a direct send attempt.
 */
export class QueueEmailDispatcher implements EmailDispatcher {
  private readonly queue: Queue<EmailMessage>;

  constructor(
    redis: Pick<RedisConfig, 'url' | 'connectTimeoutMs'>,
    private readonly fallback: EmailDispatcher,
    private readonly logger: Logger,
  ) {
    const options = buildQueueOptions(redis);
    this.queue = new Queue<EmailMessage>(EMAIL_QUEUE, {
      ...options,
      defaultJobOptions: {
        ...options.defaultJobOptions,
        attempts: 6,
        backoff: { type: 'exponential', delay: 10_000 },
      },
    });
    this.queue.on('error', (err) => this.logger.warn({ err }, 'Email queue connection error'));
  }

  async dispatch(message: EmailMessage): Promise<void> {
    try {
      await this.queue.add(EMAIL_JOB, message, { jobId: message.idempotencyKey });
    } catch (err) {
      this.logger.warn(
        { err, category: message.category },
        'Could not enqueue email; attempting direct delivery',
      );
      await this.fallback.dispatch(message);
    }
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}
