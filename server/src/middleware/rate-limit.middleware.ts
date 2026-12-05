import type { RequestHandler } from 'express';
import { rateLimit, type Store } from 'express-rate-limit';

import type { AppConfig } from '../config/app.config.js';
import { AppError } from '../utils/app-error.js';

interface RateLimiterOptions extends Readonly<AppConfig['rateLimit']> {
  /**
   * Counter storage. Defaults to in-memory, which is per-process: with N
   * instances a client effectively gets N x `max`. Pass a Redis store
   * (e.g. `rate-limit-redis`) once Redis is available.
   */
  store?: Store;
}

/**
 * Baseline limiter for general API traffic. Sends the IETF `RateLimit` and
 * `RateLimit-Policy` headers on every response and `Retry-After` on a 429.
 * Health/readiness probes are mounted before it and are never limited.
 */
export function createRateLimiter({ windowMs, max, store }: RateLimiterOptions): RequestHandler {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    ...(store && { store }),
    handler: (req, res, next) => {
      const resetTime = req.rateLimit?.resetTime;
      const retryAfterSeconds = resetTime
        ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
        : Math.ceil(windowMs / 1000);

      res.setHeader('Retry-After', String(retryAfterSeconds));
      next(
        new AppError({
          statusCode: 429,
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please try again later.',
          details: { retryAfterSeconds },
        }),
      );
    },
  });
}
