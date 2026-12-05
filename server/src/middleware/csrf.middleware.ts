import type { RequestHandler } from 'express';

import { AppError } from '../utils/app-error.js';

const csrfRejected = () =>
  new AppError({
    statusCode: 403,
    code: 'CSRF_REJECTED',
    message: 'This request was blocked because it did not come from the Eventra app',
  });

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * CSRF defence for endpoints that authenticate with the refresh-token cookie
 * (refresh, logout). Two independent checks:
 * 1. Origin (or Referer) must be the Eventra client: cross-site forms and
 *    scripts on other origins are rejected.
 * 2. `X-Requested-With: XMLHttpRequest` must be present: a custom header can't
 *    be sent cross-origin without a CORS preflight, which only our client passes.
 * Bearer-token endpoints don't need this: browsers never attach the header
 * automatically.
 */
export function createCsrfProtection(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, _res, next) => {
    const origin = originOf(req.get('origin')) ?? originOf(req.get('referer'));
    if (!origin || !allowed.has(origin)) throw csrfRejected();
    if (req.get('x-requested-with') !== 'XMLHttpRequest') throw csrfRejected();
    next();
  };
}
