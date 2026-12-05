import type { Express } from 'express';

import { createApp } from '../../src/app.js';
import { buildAppConfig, type AppConfig } from '../../src/config/app.config.js';
import { parseEnv } from '../../src/config/env.js';
import { AppLifecycle } from '../../src/infrastructure/lifecycle/app-lifecycle.js';

export const TEST_CLIENT_URL = 'http://localhost:5173';

type ConfigOverrides = Partial<Omit<AppConfig, 'rateLimit'>> & {
  rateLimit?: Partial<AppConfig['rateLimit']>;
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
      ...env,
    }),
  );
  return {
    ...base,
    ...overrides,
    rateLimit: { ...base.rateLimit, ...overrides.rateLimit },
  };
}

export interface TestApp {
  app: Express;
  config: AppConfig;
  lifecycle: AppLifecycle;
}

/** A fully wired application (same middleware pipeline as production), no network listener. */
export function createTestApp(
  options: { env?: Record<string, string>; overrides?: ConfigOverrides } = {},
): TestApp {
  const config = buildTestConfig(options.env, options.overrides);
  const lifecycle = new AppLifecycle();
  return { app: createApp({ config, lifecycle }), config, lifecycle };
}
