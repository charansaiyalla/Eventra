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

    // Development points at the local Docker Compose services.
    expect(env.MONGODB_URI).toBe('mongodb://127.0.0.1:27018/?replicaSet=rs0');
    expect(env.REDIS_URL).toBe('redis://127.0.0.1:6379');
    expect(env.DATABASE_NAME).toBe('eventra');
    expect(env.REDIS_REQUIRED).toBe(true);

    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4000,
      CLIENT_URL: 'http://localhost:5173',
      TRUST_PROXY: 0,
      RATE_LIMIT_MAX: 300,
    });
    expect(env.JWT_ACCESS_SECRET).toBeUndefined();
  });

  it('treats empty placeholders (KEY=) as unset', () => {
    const env = parseEnv({ NODE_ENV: 'test', PORT: '', MONGODB_URI: '', RESEND_API_KEY: '' });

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

describe('infrastructure variables', () => {
  it('requires infrastructure, secrets and email settings in production (no fallbacks)', () => {
    const error = captureError(() => parseEnv({ NODE_ENV: 'production' }));

    expect(error.issues).toEqual([
      'MONGODB_URI: is required in production',
      'REDIS_URL: is required in production',
      'JWT_ACCESS_SECRET: is required in production',
      'JWT_REFRESH_SECRET: is required in production',
      'RESEND_API_KEY: is required in production',
      'EMAIL_FROM: is required in production',
      'TICKET_QR_SECRET: is required in production',
    ]);
  });

  it('rejects identical access and refresh secrets', () => {
    const secret = 's'.repeat(40);
    const error = captureError(() =>
      parseEnv({ NODE_ENV: 'test', JWT_ACCESS_SECRET: secret, JWT_REFRESH_SECRET: secret }),
    );
    expect(error.issues).toEqual(['JWT_REFRESH_SECRET: must differ from JWT_ACCESS_SECRET']);
  });

  it('validates URLs, numbers and booleans', () => {
    const error = captureError(() =>
      parseEnv({
        NODE_ENV: 'test',
        MONGODB_URI: 'postgres://db',
        REDIS_URL: 'http://cache',
        MONGODB_MAX_POOL_SIZE: '0',
        REDIS_REQUIRED: 'yes',
        DATABASE_NAME: 'bad name',
      }),
    );

    expect(error.issues.map((issue) => issue.split(':')[0]).sort()).toEqual([
      'DATABASE_NAME',
      'MONGODB_MAX_POOL_SIZE',
      'MONGODB_URI',
      'REDIS_REQUIRED',
      'REDIS_URL',
    ]);
  });

  it('parses infrastructure settings', () => {
    const env = parseEnv({
      NODE_ENV: 'production',
      MONGODB_URI: 'mongodb+srv://cluster0.example.mongodb.net/?retryWrites=true',
      REDIS_URL: 'rediss://default:secret@cache.example.com:6380/2',
      JWT_ACCESS_SECRET: 'a'.repeat(40),
      JWT_REFRESH_SECRET: 'b'.repeat(40),
      RESEND_API_KEY: 're_placeholder_1',
      EMAIL_FROM: 'Eventra <no-reply@example.com>',
      TICKET_QR_SECRET: 'q'.repeat(40),
      REDIS_REQUIRED: 'false',
      MONGODB_STARTUP_RETRIES: '3',
    });

    expect(env).toMatchObject({ REDIS_REQUIRED: false, MONGODB_STARTUP_RETRIES: 3 });
  });
});

describe('buildAppConfig', () => {
  it('normalizes CLIENT_URL to an origin and only exposes internals outside production', () => {
    const dev = buildAppConfig(parseEnv({ CLIENT_URL: 'http://localhost:5173/' }));
    const prod = buildAppConfig(
      parseEnv({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb+srv://cluster0.example.mongodb.net',
        REDIS_URL: 'rediss://cache.example.com:6380',
        JWT_ACCESS_SECRET: 'a'.repeat(40),
        JWT_REFRESH_SECRET: 'b'.repeat(40),
        RESEND_API_KEY: 're_placeholder_1',
        EMAIL_FROM: 'Eventra <no-reply@example.com>',
        TICKET_QR_SECRET: 'q'.repeat(40),
      }),
    );

    expect(dev.clientUrl).toBe('http://localhost:5173');
    expect(dev.exposeErrorDetails).toBe(true);
    expect(dev.enableExampleRoutes).toBe(true);
    expect(prod.exposeErrorDetails).toBe(false);
    expect(prod.enableExampleRoutes).toBe(false);
  });
});
