import { Redis } from 'ioredis';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DependencyUnavailableError } from '../../src/infrastructure/dependency-error.js';
import { logger } from '../../src/infrastructure/logging/logger.js';
import {
  QUEUE_PREFIX,
  buildQueueConnectionOptions,
  buildQueueOptions,
} from '../../src/infrastructure/queue/queue.config.js';
import { RedisConnection } from '../../src/infrastructure/redis/redis.connection.js';

import {
  TEST_REDIS_URL,
  UNREACHABLE_REDIS_URL,
  testInfrastructureConfig,
} from './helpers/infra-env.js';

describe('RedisConnection', () => {
  let redis: RedisConnection;

  beforeAll(async () => {
    redis = new RedisConnection({ config: testInfrastructureConfig().redis, logger });
    await redis.connect();
  });

  afterAll(async () => {
    await redis.disconnect();
  });

  it('does not connect until connect() is called', () => {
    const lazy = new RedisConnection({ config: testInfrastructureConfig().redis, logger });

    expect(lazy.status).toBe('disconnected');
    expect(lazy.client.status).toBe('wait');
  });

  it('connects and reports connected', async () => {
    expect(redis.status).toBe('connected');
    await expect(redis.ping()).resolves.toBeUndefined();
    await redis.connect(); // already connected: no-op
  });

  it('sets, gets and deletes keys under the application key prefix', async () => {
    const raw = new Redis(TEST_REDIS_URL);
    try {
      await redis.client.set('infra:probe', 'value', 'EX', 60);

      expect(await redis.client.get('infra:probe')).toBe('value');
      // Stored under the prefix, which keeps app keys apart from BullMQ's.
      expect(await raw.get('eventra-test:infra:probe')).toBe('value');

      expect(await redis.client.del('infra:probe')).toBe(1);
      expect(await redis.client.get('infra:probe')).toBeNull();
    } finally {
      raw.disconnect();
    }
  });

  it('fails with a safe error when Redis is unreachable and stops reconnecting', async () => {
    const unreachable = new RedisConnection({
      config: testInfrastructureConfig({
        redis: { url: UNREACHABLE_REDIS_URL, connectTimeoutMs: 500, maxReconnectAttempts: 1 },
      }).redis,
      logger,
    });

    const error = await unreachable.connect().catch((err: unknown) => err);

    expect(error).toBeInstanceOf(DependencyUnavailableError);
    expect((error as Error).message).toBe('Redis is unavailable');
    await expect(unreachable.ping()).rejects.toThrow(/^Redis is /);

    // Bounded retries: the client gives up instead of looping forever.
    await expect
      .poll(() => unreachable.client.status, { timeout: 5_000, interval: 50 })
      .toBe('end');
    expect(unreachable.status).toBe('closed');
    await unreachable.disconnect();
  });

  it('disconnects gracefully and idempotently', async () => {
    const conn = new RedisConnection({ config: testInfrastructureConfig().redis, logger });
    await conn.connect();

    await conn.disconnect();
    expect(conn.status).toBe('closed');
    await conn.disconnect();
    await expect(conn.client.ping()).rejects.toThrow();
  });
});

describe('BullMQ connection configuration', () => {
  it('uses BullMQ-compatible options and its own connections', () => {
    const config = testInfrastructureConfig().redis;

    expect(buildQueueConnectionOptions(config, 'worker')).toMatchObject({
      url: TEST_REDIS_URL,
      maxRetriesPerRequest: null,
      enableOfflineQueue: true,
    });
    const producer = buildQueueConnectionOptions(config, 'producer');
    expect(producer.maxRetriesPerRequest).toBeNull();
    expect(producer.enableOfflineQueue).toBe(false);
    expect(producer).not.toHaveProperty('keyPrefix');
  });

  it('can enqueue and inspect a job against real Redis with the shared defaults', async () => {
    const queue = new Queue(
      'infra-connectivity-check',
      buildQueueOptions(testInfrastructureConfig().redis),
    );
    try {
      await queue.waitUntilReady();
      const job = await queue.add('probe', { ok: true });

      expect(job.opts.attempts).toBe(3);
      expect(job.opts.backoff).toEqual({ type: 'exponential', delay: 5_000 });
      expect(await queue.getJobCounts('waiting')).toEqual({ waiting: 1 });

      const raw = new Redis(TEST_REDIS_URL);
      expect(await raw.exists(`${QUEUE_PREFIX}:infra-connectivity-check:${job.id}`)).toBe(1);
      raw.disconnect();
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
    }
  });
});
