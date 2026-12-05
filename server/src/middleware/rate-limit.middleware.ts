import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit, type Store } from 'express-rate-limit';

import type { AppConfig } from '../config/app.config.js';
import { AppError } from '../utils/app-error.js';

interface RateLimiterOptions extends Readonly<AppConfig['rateLimit']> {
  /**
   * Counter storage. Defaults to in-memory, which is per-process: with N
   * instances a client effectively gets N x `max`. Pass a Redis store
   * (e.g. `rate-limit-redis`) for a shared limit across instances.
   */
  store?: Store;
  /** Distinguishes counters of different limiters sharing a store. */
  prefix?: string;
  /** Defaults to the client IP (IPv6 grouped to /56). */
  keyGenerator?: (req: Request) => string;
  message?: string;
}

/**
 * Rate limiter sending the IETF `RateLimit` / `RateLimit-Policy` headers and a
 * standardized 429 with `Retry-After`. Used for general API traffic and, with
 * tighter limits and per-account keys, for sensitive auth endpoints.
 */
export function createRateLimiter({
  windowMs,
  max,
  store,
  prefix,
  keyGenerator,
  message = 'Too many requests. Please try again later.',
}: RateLimiterOptions): RequestHandler {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    ...(store && { store }),
    ...(prefix && { identifier: prefix }),
    keyGenerator: (req) => {
      const key = keyGenerator ? keyGenerator(req) : ipKeyGenerator(req.ip ?? 'unknown');
      return prefix ? `${prefix}:${key}` : key;
    },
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
          message,
          details: { retryAfterSeconds },
        }),
      );
    },
  });
}

/** Key = client IP + normalized email from the body: slows credential stuffing per account. */
export function ipAndEmailKey(req: Request): string {
  const body = req.body as { email?: unknown } | undefined;
  const email =
    typeof body?.email === 'string' ? body.email.trim().toLowerCase().slice(0, 254) : '';
  return `${ipKeyGenerator(req.ip ?? 'unknown')}|${email}`;
}

const passThrough: RequestHandler = (_req, _res, next) => next();

/** A limiter that can be switched off (tests exercising flows, not limits). */
export function optionalLimiter(enabled: boolean, options: RateLimiterOptions): RequestHandler {
  return enabled ? createRateLimiter(options) : passThrough;
}
