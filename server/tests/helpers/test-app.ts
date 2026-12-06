import type { Express } from 'express';

import { createApp } from '../../src/app.js';
import { buildAppConfig, type AppConfig, type AuthConfig } from '../../src/config/app.config.js';
import { parseEnv } from '../../src/config/env.js';
import { AppLifecycle } from '../../src/infrastructure/lifecycle/app-lifecycle.js';
import type { Services } from '../../src/services.js';

export const TEST_CLIENT_URL = 'http://localhost:5173';

/** Fixed, test-only secrets (never used outside automated tests). */
export const TEST_SECRETS = {
  JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdefghijklmnop',
  JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789abcdefghijklmn',
  TICKET_QR_SECRET: 'test-ticket-qr-secret-0123456789abcdefghijkl',
};

export type ConfigOverrides = Partial<Omit<AppConfig, 'rateLimit' | 'auth'>> & {
  rateLimit?: Partial<AppConfig['rateLimit']>;
  auth?: Partial<AuthConfig>;
};

export function buildTestConfig(
  env: Record<string, string> = {},
  overrides: ConfigOverrides = {},
): AppConfig {
  const base = buildAppConfig(
    parseEnv({
      NODE_ENV: 'test',
      CLIENT_URL: TEST_CLIENT_URL,
      // Required in production; the HTTP app never connects to them.
      MONGODB_URI: 'mongodb://127.0.0.1:1/unused',
      REDIS_URL: 'redis://127.0.0.1:1',
      RESEND_API_KEY: '',
      EMAIL_FROM: 'Eventra Tests <tests@eventra.local>',
      ...TEST_SECRETS,
      // Production requires a provider key; this placeholder is never used to send.
      ...(env.NODE_ENV === 'production' && { RESEND_API_KEY: 're_test_placeholder_key' }),
      ...env,
    }),
  );
  return {
    ...base,
    ...overrides,
    rateLimit: { ...base.rateLimit, ...overrides.rateLimit },
    auth: { ...base.auth, ...overrides.auth },
  };
}

export interface TestApp {
  app: Express;
  config: AppConfig;
  lifecycle: AppLifecycle;
}

/** A fully wired application (same middleware pipeline as production), no network listener. */
export function createTestApp(
  options: { env?: Record<string, string>; overrides?: ConfigOverrides; services?: Services } = {},
): TestApp {
  const config = buildTestConfig(options.env, options.overrides);
  const lifecycle = new AppLifecycle();
  return { app: createApp({ config, lifecycle, services: options.services }), config, lifecycle };
}
