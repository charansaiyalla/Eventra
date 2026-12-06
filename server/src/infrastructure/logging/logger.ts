import { pino, type LoggerOptions } from 'pino';

import { env } from '../../config/env.js';

const defaultLevel: Record<typeof env.NODE_ENV, NonNullable<LoggerOptions['level']>> = {
  development: 'debug',
  test: 'silent',
  production: 'info',
};

/**
 * Paths removed from every log line. Request bodies are never logged by
 * default; these catch credentials that end up in objects passed to the logger.
 */
export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  'password',
  'token',
  'accessToken',
  'refreshToken',
  'secret',
  '*.password',
  '*.newPassword',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.secret',
  '*.apiKey',
  '*.cardNumber',
  '*.cvv',
  // QR ticket credentials, payment signatures and provider keys (defence in depth:
  // request bodies are not logged, but objects passed to the logger might be).
  'credential',
  '*.credential',
  '*.credentialNonce',
  '*.credentialHash',
  '*.razorpay_signature',
  '*.signature',
  '*.keySecret',
  '*.webhookSecret',
];

/** The single application logger. Use `req.log` inside requests (it adds the request ID). */
export const logger = pino({
  level: env.LOG_LEVEL ?? defaultLevel[env.NODE_ENV],
  base: { service: 'eventra-api', env: env.NODE_ENV },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' },
  // Human-readable output for local development; JSON lines everywhere else.
  ...(env.NODE_ENV === 'development' && {
    transport: {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'SYS:HH:MM:ss.l',
        ignore: 'pid,hostname,service,env',
      },
    },
  }),
});
