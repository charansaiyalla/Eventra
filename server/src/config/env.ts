import { existsSync } from 'node:fs';
import { z } from 'zod';

// Load server/.env for local development. In deployed environments variables
// are injected by the platform and no file is present.
if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

/**
 * Only variables the application uses *today* are validated here. Secrets for
 * MongoDB, Redis, JWT, Razorpay, Cloudinary and Resend are documented in
 * .env.example and will be added to this schema by the module that needs them.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CLIENT_URL: z.url().default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // The logger depends on this config, so report directly and fail fast.
  console.error('Invalid environment configuration:\n' + z.prettifyError(parsed.error));
  process.exit(1);
}

export const env = parsed.data;

export const isProduction = env.NODE_ENV === 'production';
