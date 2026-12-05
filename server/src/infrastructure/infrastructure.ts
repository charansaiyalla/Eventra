import type { Logger } from 'pino';

import type { InfrastructureConfig } from '../config/infrastructure.config.js';

import { MongoDatabase } from './database/mongo.connection.js';
import { DependencyUnavailableError } from './dependency-error.js';
import type { AppLifecycle } from './lifecycle/app-lifecycle.js';
import { RedisConnection } from './redis/redis.connection.js';

/**
 * Every external connection the API process owns. Created once in server.ts
 * (or a test), connected before the HTTP server listens, closed by lifecycle
 * shutdown hooks after it stops.
 */
export class Infrastructure {
  readonly mongo: MongoDatabase;
  readonly redis: RedisConnection;
  private readonly log: Logger;

  constructor(
    config: InfrastructureConfig,
    logger: Logger,
    deps: { mongo?: MongoDatabase; redis?: RedisConnection } = {},
  ) {
    this.log = logger;
    this.mongo = deps.mongo ?? new MongoDatabase({ config: config.mongo, logger });
    this.redis = deps.redis ?? new RedisConnection({ config: config.redis, logger });
  }

  /**
   * Connects MongoDB (always required) and Redis. Throws when a required
   * dependency is unavailable; an optional Redis outage is logged and the
   * client keeps reconnecting in the background.
   */
  async connect(): Promise<void> {
    await this.mongo.connect();
    try {
      await this.redis.connect();
    } catch (err) {
      if (this.redis.required) throw err;
      this.log.warn(
        { reason: err instanceof DependencyUnavailableError ? err.message : 'unknown' },
        'Redis is unavailable; continuing because REDIS_REQUIRED=false',
      );
    }
  }

  /**
   * Readiness checks and shutdown hooks. Hooks run in reverse registration
   * order, so Redis closes before MongoDB (future queue producers, registered
   * later, will close before both).
   */
  registerWith(lifecycle: AppLifecycle): void {
    lifecycle.registerReadinessCheck({
      name: 'mongodb',
      critical: true,
      timeoutMs: 1_500,
      check: () => this.mongo.ping(),
    });
    lifecycle.registerReadinessCheck({
      name: 'redis',
      critical: this.redis.required,
      timeoutMs: 1_000,
      check: () => this.redis.ping(),
    });

    lifecycle.registerShutdownHook({ name: 'mongodb', run: () => this.mongo.disconnect() });
    lifecycle.registerShutdownHook({ name: 'redis', run: () => this.redis.disconnect() });
  }
}
