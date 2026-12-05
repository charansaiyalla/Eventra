import type { Request, Response } from 'express';
import { pinoHttp } from 'pino-http';

import { logger } from './logger.js';

/**
 * One log line per completed request: request ID, method, path, status and
 * duration. Headers, query strings and bodies are deliberately left out because
 * they can carry tokens, cookies or personal data.
 */
export const requestLogger = pinoHttp<Request, Response>({
  logger,
  // Reuse the ID assigned by the request-id middleware (registered first).
  genReqId: (req) => req.requestId,
  // Set by the error middleware; evaluated again when the response finishes.
  customProps: (_req, res) => (res.locals.errorCode ? { errorCode: res.locals.errorCode } : {}),
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  customSuccessMessage: (req, res, responseTime) =>
    `${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${Math.round(responseTime)}ms`,
  customErrorMessage: (req, res) =>
    `${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} failed`,
  serializers: {
    req: (req: { id: string; method: string; url: string; headers: Record<string, unknown> }) => ({
      id: req.id,
      method: req.method,
      path: req.url.split('?')[0],
      userAgent: req.headers['user-agent'],
    }),
    res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
  },
});
