import { env, type Env } from './env.js';

export interface MongoConfig {
  uri: string;
  dbName: string;
  /** Identifies this service in MongoDB server logs and Atlas metrics. */
  appName: string;
  serverSelectionTimeoutMs: number;
  connectTimeoutMs: number;
  maxPoolSize: number;
  /** Extra attempts after the first failed startup connection. */
  startupRetries: number;
  /** Backoff between startup attempts: min(base * 2^(attempt - 1), max) + jitter. */
  retryBaseDelayMs: number;
  retryMaxDelayMs: number;
}

export interface RedisConfig {
  url: string;
  /** Required: the API refuses to start and reports not ready without it. */
  required: boolean;
  connectTimeoutMs: number;
  maxReconnectAttempts: number;
  /** Prefix for every application key, so tools and tests can scope them. */
  keyPrefix: string;
}

export interface InfrastructureConfig {
  mongo: MongoConfig;
  redis: RedisConfig;
}

/**
 * Builds infrastructure settings. Throws when a URL is missing: in tests the
 * HTTP app runs without infrastructure, so only server startup calls this.
 */
export function buildInfrastructureConfig(source: Env): InfrastructureConfig {
  if (!source.MONGODB_URI) throw new Error('MONGODB_URI is not configured');
  if (!source.REDIS_URL) throw new Error('REDIS_URL is not configured');

  return {
    mongo: {
      uri: source.MONGODB_URI,
      dbName: source.DATABASE_NAME,
      appName: 'eventra-api',
      serverSelectionTimeoutMs: source.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
      connectTimeoutMs: source.MONGODB_CONNECT_TIMEOUT_MS,
      maxPoolSize: source.MONGODB_MAX_POOL_SIZE,
      startupRetries: source.MONGODB_STARTUP_RETRIES,
      retryBaseDelayMs: 500,
      retryMaxDelayMs: 8_000,
    },
    redis: {
      url: source.REDIS_URL,
      required: source.REDIS_REQUIRED,
      connectTimeoutMs: source.REDIS_CONNECT_TIMEOUT_MS,
      maxReconnectAttempts: source.REDIS_MAX_RECONNECT_ATTEMPTS,
      keyPrefix: 'eventra:',
    },
  };
}

export const loadInfrastructureConfig = (): InfrastructureConfig => buildInfrastructureConfig(env);
