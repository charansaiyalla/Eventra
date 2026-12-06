import { existsSync } from 'node:fs';

import { z } from 'zod';

/**
 * The ONLY module that reads `process.env`. Everything else imports the typed
 * `env` object (or the derived `appConfig`).
 */

/** Treat `KEY=` (empty placeholder in .env) the same as an unset variable. */
const blankToUndefined = (value: unknown) => (value === '' ? undefined : value);

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(blankToUndefined, schema.optional());

/** `prefault` runs the fallback through the schema (coercion, transforms), unlike `default`. */
const withDefault = <T extends z.ZodType>(schema: T, fallback: z.input<T>) =>
  z.preprocess(blankToUndefined, schema.prefault(fallback as never));

const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

const bool = (fallback: boolean) =>
  withDefault(
    z.enum(['true', 'false']).transform((value) => value === 'true'),
    fallback ? 'true' : 'false',
  );

const secret = (minLength: number) =>
  optional(z.string().min(minLength, `must be at least ${minLength} characters`));

const mongoUri = z
  .string()
  .regex(/^mongodb(\+srv)?:\/\/[^\s]+$/, 'must be a mongodb:// or mongodb+srv:// URI');
const redisUrl = z.url({ protocol: /^rediss?$/, error: 'must be a redis:// or rediss:// URL' });

/** Local Docker Compose services (see docker-compose.yml). Development only. */
export const DEVELOPMENT_DEFAULTS = {
  MONGODB_URI: 'mongodb://127.0.0.1:27018/?replicaSet=rs0',
  REDIS_URL: 'redis://127.0.0.1:6379',
} as const;

const envSchema = z
  .object({
    // --- Core ---------------------------------------------------------------
    NODE_ENV: withDefault(z.enum(['development', 'test', 'production']), 'development'),
    PORT: withDefault(int(1, 65535), 4000),
    CLIENT_URL: withDefault(z.url({ protocol: /^https?$/ }), 'http://localhost:5173'),
    LOG_LEVEL: optional(z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])),

    /** Number of reverse-proxy hops to trust for client IPs (0 = trust none). */
    TRUST_PROXY: withDefault(int(0, 10), 0),
    RATE_LIMIT_WINDOW_MS: withDefault(z.coerce.number().int().min(1000), 15 * 60 * 1000),
    RATE_LIMIT_MAX: withDefault(z.coerce.number().int().min(1), 300),
    SHUTDOWN_TIMEOUT_MS: withDefault(int(1000, 120_000), 10_000),

    // --- MongoDB (required outside tests) -------------------------------------
    MONGODB_URI: optional(mongoUri),
    /** Database used by the app. Overrides any database path in MONGODB_URI. */
    DATABASE_NAME: withDefault(
      z.string().regex(/^[A-Za-z0-9_-]{1,63}$/, 'must be 1-63 letters, digits, _ or -'),
      'eventra',
    ),
    MONGODB_SERVER_SELECTION_TIMEOUT_MS: withDefault(int(500, 60_000), 5_000),
    MONGODB_CONNECT_TIMEOUT_MS: withDefault(int(500, 60_000), 10_000),
    MONGODB_MAX_POOL_SIZE: withDefault(int(1, 500), 20),
    /** Extra connection attempts at startup (exponential backoff) before failing. */
    MONGODB_STARTUP_RETRIES: withDefault(int(0, 20), 5),

    // --- Redis ------------------------------------------------------------------
    REDIS_URL: optional(redisUrl),
    /** When true, the API refuses to start (and is not ready) without Redis. */
    REDIS_REQUIRED: bool(true),
    REDIS_CONNECT_TIMEOUT_MS: withDefault(int(500, 60_000), 5_000),
    /** Reconnect attempts after a lost connection before giving up (no infinite loop). */
    REDIS_MAX_RECONNECT_ATTEMPTS: withDefault(int(0, 1_000), 20),

    // --- Authentication ---------------------------------------------------------
    /** HMAC key for access-token JWTs. Required in production. */
    JWT_ACCESS_SECRET: secret(32),
    /** Pepper for refresh/verification token hashes. Required in production. */
    JWT_REFRESH_SECRET: secret(32),
    ACCESS_TOKEN_TTL_SECONDS: withDefault(int(60, 3_600), 900),
    /** Absolute lifetime of a login session (refresh tokens rotate within it). */
    REFRESH_TOKEN_TTL_DAYS: withDefault(int(1, 90), 30),
    /** strict works when client and API share a site (app.example.com + api.example.com). */
    REFRESH_COOKIE_SAMESITE: withDefault(z.enum(['strict', 'lax', 'none']), 'strict'),
    /** Optional cookie Domain; leave empty to scope the cookie to the API host. */
    COOKIE_DOMAIN: optional(z.string().regex(/^\.?[a-z0-9.-]+$/i, 'must be a hostname')),
    /** Google Identity Services OAuth client ID; Google Login is disabled when empty. */
    GOOGLE_CLIENT_ID: optional(
      z.string().regex(/\.apps\.googleusercontent\.com$/, 'must be a Google OAuth client ID'),
    ),

    // --- Email -------------------------------------------------------------------
    RESEND_API_KEY: secret(8),
    /** Sender, e.g. "Eventra <no-reply@mail.eventra.app>" (domain verified in Resend). */
    EMAIL_FROM: optional(z.string().min(3)),
    /** queue: BullMQ with retries (needs Redis + worker). direct: send in-process. */
    EMAIL_DELIVERY: withDefault(z.enum(['queue', 'direct']), 'queue'),

    // --- Commerce -------------------------------------------------------------
    /** How long reserved tickets are held for checkout. */
    RESERVATION_TTL_MINUTES: withDefault(z.coerce.number().int().min(2).max(30), 10),
    /** Tax added at checkout, in basis points (1800 = 18%). 0 = prices are tax-inclusive. */
    BOOKING_TAX_BPS: withDefault(z.coerce.number().int().min(0).max(5000), 0),
    /** Optional platform commission (basis points) shown in organizer finance. Unset = not reported. */
    PLATFORM_FEE_BPS: optional(z.coerce.number().int().min(0).max(5000)),

    // --- Digital tickets ------------------------------------------------------
    /** HMAC key that derives QR ticket credentials. Required in production; never rotate casually (tickets stop scanning). */
    TICKET_QR_SECRET: secret(32),

    // --- AI (Module 25) --------------------------------------------------------
    /** anthropic: Claude via the official SDK. Unset/none: AI features report "not configured". */
    AI_PROVIDER: withDefault(z.enum(['anthropic', 'none']), 'none'),
    AI_API_KEY: secret(8),
    AI_MODEL: withDefault(z.string().min(3).max(100), 'claude-opus-5-5'),
    /** Optional API base URL (proxies / gateways). Must be https in production. */
    AI_BASE_URL: optional(z.url()),
    AI_TIMEOUT_MS: withDefault(int(2_000, 120_000), 45_000),
    /** Successful + failed AI requests allowed per user / organization per UTC day. */
    AI_USER_DAILY_LIMIT: withDefault(int(0, 10_000), 40),
    AI_ORG_DAILY_LIMIT: withDefault(int(0, 100_000), 300),
    /** USD per million tokens, for cost estimates in usage records (defaults: Claude Opus 5.5 list prices). */
    AI_INPUT_USD_PER_MTOK: withDefault(z.coerce.number().min(0).max(1_000), 4),
    AI_OUTPUT_USD_PER_MTOK: withDefault(z.coerce.number().min(0).max(1_000), 20),
    /** Shown by the support assistant when it escalates (e.g. support@yourdomain). */
    SUPPORT_EMAIL: optional(z.email()),

    // --- Future integrations: optional until their module wires them up -----
    RAZORPAY_KEY_ID: optional(z.string().min(1)),
    RAZORPAY_KEY_SECRET: secret(8),
    RAZORPAY_WEBHOOK_SECRET: secret(8),
    CLOUDINARY_CLOUD_NAME: optional(z.string().min(1)),
    CLOUDINARY_API_KEY: optional(z.string().min(1)),
    CLOUDINARY_API_SECRET: secret(8),
  })
  .superRefine((env, ctx) => {
    if (env.JWT_ACCESS_SECRET && env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_REFRESH_SECRET'],
        message: 'must differ from JWT_ACCESS_SECRET',
      });
    }
    if (env.NODE_ENV !== 'production') return;
    // No silent localhost fallbacks in production.
    const required = [
      'MONGODB_URI',
      'REDIS_URL',
      'JWT_ACCESS_SECRET',
      'JWT_REFRESH_SECRET',
      'RESEND_API_KEY',
      'EMAIL_FROM',
      'TICKET_QR_SECRET',
    ] as const;
    for (const key of required) {
      if (!env[key])
        ctx.addIssue({ code: 'custom', path: [key], message: 'is required in production' });
    }
  })
  .transform((env) =>
    env.NODE_ENV === 'development'
      ? {
          ...env,
          MONGODB_URI: env.MONGODB_URI ?? DEVELOPMENT_DEFAULTS.MONGODB_URI,
          REDIS_URL: env.REDIS_URL ?? DEVELOPMENT_DEFAULTS.REDIS_URL,
        }
      : env,
  );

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
