import type { InfrastructureConfig } from '../../../src/config/infrastructure.config.js';

/**
 * Connection targets for infrastructure tests. Defaults match
 * docker-compose.yml; override with TEST_MONGODB_URI / TEST_REDIS_URL.
 * Tests use their own database and Redis logical DB, never the dev data.
 */
export const TEST_MONGODB_URI =
  process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27018/?replicaSet=rs0';
export const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/15';
export const TEST_DATABASE_NAME = 'eventra_infra_test';

/** Ports with nothing listening, used to simulate unavailable services. */
export const UNREACHABLE_MONGODB_URI = 'mongodb://127.0.0.1:27999/?directConnection=true';
export const UNREACHABLE_REDIS_URL = 'redis://127.0.0.1:6399';

export function testInfrastructureConfig(
  overrides: {
    mongo?: Partial<InfrastructureConfig['mongo']>;
    redis?: Partial<InfrastructureConfig['redis']>;
  } = {},
): InfrastructureConfig {
  return {
    mongo: {
      uri: TEST_MONGODB_URI,
      dbName: TEST_DATABASE_NAME,
      appName: 'eventra-infra-tests',
      serverSelectionTimeoutMs: 5_000,
      connectTimeoutMs: 5_000,
      maxPoolSize: 5,
      startupRetries: 0,
      retryBaseDelayMs: 50,
      retryMaxDelayMs: 200,
      ...overrides.mongo,
    },
    redis: {
      url: TEST_REDIS_URL,
      required: true,
      connectTimeoutMs: 2_000,
      maxReconnectAttempts: 2,
      keyPrefix: 'eventra-test:',
      ...overrides.redis,
    },
  };
}
