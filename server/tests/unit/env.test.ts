import { describe, expect, it } from 'vitest';

import { buildAppConfig } from '../../src/config/app.config.js';
import { EnvValidationError, parseEnv } from '../../src/config/env.js';

function captureError(fn: () => unknown): EnvValidationError {
  try {
    fn();
  } catch (err) {
    if (err instanceof EnvValidationError) return err;
    throw err;
  }
  throw new Error('expected parseEnv to throw');
}

describe('parseEnv', () => {
  it('starts with safe defaults and no third-party credentials', () => {
    const env = parseEnv({});

    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4000,
      CLIENT_URL: 'http://localhost:5173',
      TRUST_PROXY: 0,
      RATE_LIMIT_MAX: 300,
    });
    expect(env.MONGODB_URI).toBeUndefined();
    expect(env.JWT_ACCESS_SECRET).toBeUndefined();
  });

  it('treats empty placeholders (KEY=) as unset', () => {
    const env = parseEnv({ PORT: '', MONGODB_URI: '', RESEND_API_KEY: '' });

    expect(env.PORT).toBe(4000);
    expect(env.MONGODB_URI).toBeUndefined();
    expect(env.RESEND_API_KEY).toBeUndefined();
  });

  it('coerces numeric variables', () => {
    expect(parseEnv({ PORT: '8080', TRUST_PROXY: '1' })).toMatchObject({
      PORT: 8080,
      TRUST_PROXY: 1,
    });
  });

  it('names every invalid variable in one error', () => {
    const error = captureError(() =>
      parseEnv({ NODE_ENV: 'staging', PORT: '70000', CLIENT_URL: 'not-a-url' }),
    );

    expect(error.issues).toHaveLength(3);
    expect(error.message).toMatch(/NODE_ENV:/);
    expect(error.message).toMatch(/PORT:/);
    expect(error.message).toMatch(/CLIENT_URL:/);
  });

  it('never includes the rejected value in the error (it may be a secret)', () => {
    const error = captureError(() =>
      parseEnv({ JWT_ACCESS_SECRET: 'tooShortSecret', MONGODB_URI: 'http://user:pa55word@db' }),
    );

    expect(error.message).toMatch(/JWT_ACCESS_SECRET: must be at least 32 characters/);
    expect(error.message).toMatch(/MONGODB_URI/);
    expect(error.message).not.toContain('tooShortSecret');
    expect(error.message).not.toContain('pa55word');
  });
});

describe('buildAppConfig', () => {
  it('normalizes CLIENT_URL to an origin and only exposes internals outside production', () => {
    const dev = buildAppConfig(parseEnv({ CLIENT_URL: 'http://localhost:5173/' }));
    const prod = buildAppConfig(parseEnv({ NODE_ENV: 'production' }));

    expect(dev.clientUrl).toBe('http://localhost:5173');
    expect(dev.exposeErrorDetails).toBe(true);
    expect(dev.enableExampleRoutes).toBe(true);
    expect(prod.exposeErrorDetails).toBe(false);
    expect(prod.enableExampleRoutes).toBe(false);
  });
});
