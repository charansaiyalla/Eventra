import { existsSync } from 'node:fs';

import { z } from 'zod';

/**
 * The ONLY module that reads `process.env`. Everything else imports the typed
 * `env` object (or the derived `appConfig`).
 */

/** Treat `KEY=` (empty placeholder in .env) the same as an unset variable. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const withDefault = <T extends z.ZodType>(schema: T, fallback: z.input<T>) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.default(fallback as never));

const secret = (minLength: number) =>
  optional(z.string().min(minLength, `must be at least ${minLength} characters`));

const envSchema = z.object({
  // --- Required to run the API (all have safe local defaults) -------------
  NODE_ENV: withDefault(z.enum(['development', 'test', 'production']), 'development'),
  PORT: withDefault(z.coerce.number().int().min(1).max(65535), 4000),
  CLIENT_URL: withDefault(z.url({ protocol: /^https?$/ }), 'http://localhost:5173'),
  LOG_LEVEL: optional(z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])),

  /** Number of reverse-proxy hops to trust for client IPs (0 = trust none). */
  TRUST_PROXY: withDefault(z.coerce.number().int().min(0).max(10), 0),
  RATE_LIMIT_WINDOW_MS: withDefault(z.coerce.number().int().min(1000), 15 * 60 * 1000),
  RATE_LIMIT_MAX: withDefault(z.coerce.number().int().min(1), 300),
  SHUTDOWN_TIMEOUT_MS: withDefault(z.coerce.number().int().min(1000).max(120_000), 10_000),

  // --- Future integrations: optional until their module wires them up -----
  MONGODB_URI: optional(z.string().regex(/^mongodb(\+srv)?:\/\//, 'must be a mongodb:// URI')),
  REDIS_URL: optional(z.string().regex(/^rediss?:\/\//, 'must be a redis:// URI')),
  JWT_ACCESS_SECRET: secret(32),
  JWT_REFRESH_SECRET: secret(32),
  RAZORPAY_KEY_ID: optional(z.string().min(1)),
  RAZORPAY_KEY_SECRET: secret(8),
  RAZORPAY_WEBHOOK_SECRET: secret(8),
  CLOUDINARY_CLOUD_NAME: optional(z.string().min(1)),
  CLOUDINARY_API_KEY: optional(z.string().min(1)),
  CLOUDINARY_API_SECRET: secret(8),
  RESEND_API_KEY: secret(8),
});

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid environment configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'EnvValidationError';
  }
}

/**
 * Validates a set of environment variables. Error messages name the variable
 * and the rule that failed, never the submitted value (it may be a secret).
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  return result.data;
}

// Local development reads server/.env. Deployed environments inject variables
// directly, and tests control their own environment.
if (process.env.NODE_ENV !== 'test' && existsSync('.env')) {
  process.loadEnvFile('.env');
}

export const env: Env = parseEnv(process.env);
