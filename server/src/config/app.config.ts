import { API_PREFIX } from '@eventra/shared';

import { env, type Env } from './env.js';

/**
 * Application settings derived from the validated environment. `createApp`
 * receives this object explicitly, so tests can build variations of it
 * without touching `process.env`.
 */
export interface AppConfig {
  nodeEnv: Env['NODE_ENV'];
  isProduction: boolean;
  serviceName: string;
  port: number;
  apiPrefix: string;
  clientUrl: string;
  /** Express `trust proxy` hop count. 0 disables it. */
  trustProxy: number;
  /** Maximum accepted JSON body size. */
  bodyLimit: string;
  rateLimit: {
    windowMs: number;
    max: number;
  };
  shutdownTimeoutMs: number;
  /** Include stack traces and internal error messages in error responses. */
  exposeErrorDetails: boolean;
  /** Mount the `/examples` validation/error demo routes. */
  enableExampleRoutes: boolean;
}

export function buildAppConfig(source: Env): AppConfig {
  const isProduction = source.NODE_ENV === 'production';

  return {
    nodeEnv: source.NODE_ENV,
    isProduction,
    serviceName: 'eventra-api',
    port: source.PORT,
    apiPrefix: API_PREFIX,
    // CORS compares exact origins, so drop any trailing slash from the URL.
    clientUrl: new URL(source.CLIENT_URL).origin,
    trustProxy: source.TRUST_PROXY,
    bodyLimit: '100kb',
    rateLimit: {
      windowMs: source.RATE_LIMIT_WINDOW_MS,
      max: source.RATE_LIMIT_MAX,
    },
    shutdownTimeoutMs: source.SHUTDOWN_TIMEOUT_MS,
    exposeErrorDetails: !isProduction,
    enableExampleRoutes: !isProduction,
  };
}

export const appConfig: AppConfig = buildAppConfig(env);
