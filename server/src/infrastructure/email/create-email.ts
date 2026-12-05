import path from 'node:path';

import type { Logger } from 'pino';

import type { AppConfig } from '../../config/app.config.js';

import { DirectEmailDispatcher } from './dispatchers.js';
import type { EmailTransport } from './email.types.js';
import { MemoryTransport, OutboxTransport, ResendTransport } from './transports.js';

/**
 * Resend when an API key is configured (always in production); otherwise the
 * local outbox in development and memory in tests.
 */
export function createEmailTransport(config: AppConfig, logger: Logger): EmailTransport {
  if (config.email.resendApiKey) {
    return new ResendTransport(config.email.resendApiKey, config.email.from);
  }
  if (config.nodeEnv === 'test') return new MemoryTransport();
  return new OutboxTransport(path.resolve('.dev-mailbox'), logger.child({ component: 'email' }));
}

export function createDirectDispatcher(config: AppConfig, logger: Logger): DirectEmailDispatcher {
  return new DirectEmailDispatcher(
    createEmailTransport(config, logger),
    logger.child({ component: 'email' }),
  );
}
