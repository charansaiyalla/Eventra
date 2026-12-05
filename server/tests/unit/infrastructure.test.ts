import { describe, expect, it } from 'vitest';

import { buildInfrastructureConfig } from '../../src/config/infrastructure.config.js';
import { parseEnv } from '../../src/config/env.js';
import { findUndefinedFilterPath } from '../../src/infrastructure/database/mongoose.config.js';
import { backoffDelay } from '../../src/infrastructure/dependency-error.js';
import { buildQueueConnectionOptions } from '../../src/infrastructure/queue/queue.config.js';
import { redactConnectionString } from '../../src/infrastructure/redact.js';

describe('redactConnectionString', () => {
  it.each([
    [
      'mongodb+srv://user:p%40ss@cluster0.ab1cd.mongodb.net/eventra?retryWrites=true',
      'mongodb+srv://cluster0.ab1cd.mongodb.net',
    ],
    ['mongodb://a:1,b:2/?replicaSet=rs0', 'mongodb://a:1,b:2'],
    ['rediss://default:secret@cache.example.com:6380/2', 'rediss://cache.example.com:6380'],
    ['redis://127.0.0.1:6379', 'redis://127.0.0.1:6379'],
  ])('%s -> %s', (input, expected) => {
    expect(redactConnectionString(input)).toBe(expected);
  });
});

describe('backoffDelay', () => {
  it('grows exponentially, stays within +/-20% jitter and respects the cap', () => {
    for (let i = 0; i < 50; i += 1) {
      expect(backoffDelay(1, 500, 8_000)).toBeGreaterThanOrEqual(400);
      expect(backoffDelay(1, 500, 8_000)).toBeLessThanOrEqual(600);
      expect(backoffDelay(3, 500, 8_000)).toBeGreaterThanOrEqual(1_600);
      expect(backoffDelay(3, 500, 8_000)).toBeLessThanOrEqual(2_400);
      expect(backoffDelay(10, 500, 8_000)).toBeLessThanOrEqual(9_600);
    }
  });
});

describe('findUndefinedFilterPath', () => {
  it('finds undefined values at any depth', () => {
    expect(findUndefinedFilterPath({ email: undefined })).toBe('email');
    expect(findUndefinedFilterPath({ $or: [{ a: 1 }, { b: { $eq: undefined } }] })).toBe(
      '$or[1].b.$eq',
    );
  });

  it('accepts complete filters, including null and non-plain values', () => {
    expect(findUndefinedFilterPath({ email: 'a@b.c', deletedAt: null })).toBeNull();
    expect(findUndefinedFilterPath({ createdAt: { $gt: new Date() } })).toBeNull();
    expect(findUndefinedFilterPath({})).toBeNull();
  });
});

describe('buildInfrastructureConfig', () => {
  it('maps validated env to typed connection settings', () => {
    const config = buildInfrastructureConfig(
      parseEnv({ NODE_ENV: 'development', DATABASE_NAME: 'eventra_dev', REDIS_REQUIRED: 'false' }),
    );

    expect(config.mongo).toMatchObject({
      uri: 'mongodb://127.0.0.1:27018/?replicaSet=rs0',
      dbName: 'eventra_dev',
      startupRetries: 5,
      serverSelectionTimeoutMs: 5_000,
    });
    expect(config.redis).toMatchObject({ required: false, keyPrefix: 'eventra:' });
  });

  it('throws when the URLs are not configured (test environment)', () => {
    expect(() => buildInfrastructureConfig(parseEnv({ NODE_ENV: 'test' }))).toThrow(
      'MONGODB_URI is not configured',
    );
  });
});

describe('buildQueueConnectionOptions', () => {
  it('meets BullMQ requirements and never shares the app key prefix', () => {
    const options = buildQueueConnectionOptions(
      { url: 'rediss://cache.example.com:6380/1', connectTimeoutMs: 5_000 },
      'worker',
    );

    expect(options).toEqual({
      url: 'rediss://cache.example.com:6380/1',
      connectTimeout: 5_000,
      maxRetriesPerRequest: null,
      enableOfflineQueue: true,
    });
  });
});
