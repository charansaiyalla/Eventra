import { Redis, type RedisOptions } from 'ioredis';
import type { Logger } from 'pino';

import type { RedisConfig } from '../../config/infrastructure.config.js';
import { DependencyUnavailableError } from '../dependency-error.js';
import { redactConnectionString } from '../redact.js';

export type RedisStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'closed';

interface RedisConnectionOptions {
  config: RedisConfig;
  logger: Logger;
}

/**
 * Owns the API's single general-purpose Redis client (caching, rate limits,
 * locks in later modules). BullMQ uses its own connections; see
 * infrastructure/queue/queue.config.ts.
 */
export class RedisConnection {
  readonly client: Redis;
  readonly required: boolean;
  private readonly log: Logger;
  private readonly target: string;
  private closing = false;
  private lastErrorMessage: string | null = null;
  /** Whether the connection was ever established; "lost" only makes sense after that. */
  private wasReady = false;

  constructor({ config, logger }: RedisConnectionOptions) {
    this.required = config.required;
    this.log = logger.child({ component: 'redis' });
    this.target = redactConnectionString(config.url);
    this.client = new Redis(config.url, buildClientOptions(config, this.log));
    this.attachEventListeners();
  }

  /** Application-level status derived from the ioredis state machine. */
  get status(): RedisStatus {
    switch (this.client.status) {
      case 'ready':
        return 'connected';
      case 'connecting':
      case 'connect':
        return 'connecting';
      case 'reconnecting':
        return 'reconnecting';
      case 'end':
      case 'close':
        return 'closed';
      default:
        return 'disconnected';
    }
  }

  get isConnected(): boolean {
    return this.status === 'connected';
  }

  /** Opens the connection once and confirms it with PING. */
  async connect(): Promise<void> {
    if (this.isConnected) return;
    this.log.info({ target: this.target }, 'Connecting to Redis');
    try {
      if (this.client.status === 'wait' || this.client.status === 'end') {
        await this.client.connect();
      }
      await this.client.ping();
    } catch (err) {
      throw new DependencyUnavailableError('Redis is unavailable', { cause: err });
    }
  }

  /** Readiness probe: a single PING (no keys touched). */
  async ping(): Promise<void> {
    if (!this.isConnected) throw new DependencyUnavailableError(`Redis is ${this.status}`);
    try {
      await this.client.ping();
    } catch (err) {
      throw new DependencyUnavailableError('Redis did not respond to ping', { cause: err });
    }
  }

  /** QUIT lets pending replies arrive; falls back to a hard close if not connected. */
  async disconnect(): Promise<void> {
    if (this.client.status === 'end') return;
    this.closing = true;
    if (this.client.status === 'ready') {
      await this.client.quit();
    } else {
      this.client.disconnect(false);
    }
    this.log.info('Redis connection closed');
  }

  private attachEventListeners(): void {
    this.client.on('ready', () => {
      this.wasReady = true;
      this.lastErrorMessage = null;
      this.log.info({ target: this.target }, 'Redis connected');
    });
    this.client.on('error', (err: Error) => {
      // ioredis emits the same error on every retry; log each distinct one once.
      if (err.message === this.lastErrorMessage) return;
      this.lastErrorMessage = err.message;
      this.log.error({ reason: `${err.name}: ${err.message}` }, 'Redis connection error');
    });
    this.client.on('close', () => {
      if (!this.closing && this.wasReady) {
        this.wasReady = false;
        this.log.warn('Redis connection lost');
      }
    });
    this.client.on('end', () => {
      if (!this.closing) this.log.error('Redis reconnect attempts exhausted; giving up');
    });
  }
}

function buildClientOptions(config: RedisConfig, log: Logger): RedisOptions {
  return {
    // Connect explicitly from connect(), never as a side effect of construction.
    lazyConnect: true,
    connectTimeout: config.connectTimeoutMs,
    keyPrefix: config.keyPrefix,
    // Fail commands fast instead of queueing them while Redis is down, so
    // callers (and readiness) see the outage immediately.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    // Bounded reconnects with capped backoff; returning null stops retrying.
    retryStrategy: (attempt) => {
      if (attempt > config.maxReconnectAttempts) return null;
      const delay = Math.min(100 * 2 ** (attempt - 1), 5_000);
      log.warn(
        { attempt, maxAttempts: config.maxReconnectAttempts, delayMs: delay },
        'Redis reconnecting',
      );
      return delay;
    },
  };
}
