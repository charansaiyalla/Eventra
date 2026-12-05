import { Worker } from 'bullmq';
import type { Logger } from 'pino';

import type { RedisConfig } from '../config/infrastructure.config.js';
import { EMAIL_QUEUE } from '../infrastructure/email/dispatchers.js';
import type { EmailMessage, EmailTransport } from '../infrastructure/email/email.types.js';
import { buildQueueConnectionOptions, QUEUE_PREFIX } from '../infrastructure/queue/queue.config.js';

/**
 * Delivers queued emails. A thrown error makes BullMQ retry the job with the
 * queue's backoff; Resend's idempotency key (= job ID) prevents duplicates if
 * a send succeeded but the acknowledgement was lost.
 */
export function createEmailWorker(
  redis: Pick<RedisConfig, 'url' | 'connectTimeoutMs'>,
  transport: EmailTransport,
  logger: Logger,
): Worker<EmailMessage> {
  const log = logger.child({ component: 'email-worker' });
  const worker = new Worker<EmailMessage>(
    EMAIL_QUEUE,
    async (job) => {
      await transport.send(job.data);
      log.info(
        { jobId: job.id, category: job.data.category, attempt: job.attemptsMade + 1 },
        'Email sent',
      );
    },
    {
      connection: buildQueueConnectionOptions(redis, 'worker'),
      prefix: QUEUE_PREFIX,
      concurrency: 5,
    },
  );

  worker.on('failed', (job, err) => {
    log.warn(
      { jobId: job?.id, category: job?.data.category, attempt: job?.attemptsMade, err },
      'Email delivery attempt failed',
    );
  });
  worker.on('error', (err) => log.error({ err }, 'Email worker error'));
  return worker;
}
