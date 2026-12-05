import type { RequestHandler } from 'express';

import type { AppLifecycle } from '../infrastructure/lifecycle/app-lifecycle.js';
import { AppError } from '../utils/app-error.js';

/**
 * Once shutdown starts, the server stops accepting connections, but clients on
 * existing keep-alive connections can still send requests. Answer those with
 * 503 and `Connection: close` so they retry against another instance.
 * Requests already in progress are not affected.
 */
export function createShutdownMiddleware(lifecycle: AppLifecycle): RequestHandler {
  return (_req, res, next) => {
    if (!lifecycle.isShuttingDown) {
      next();
      return;
    }
    res.setHeader('Connection', 'close');
    next(
      new AppError({
        statusCode: 503,
        code: 'SERVICE_SHUTTING_DOWN',
        message: 'The server is shutting down. Please retry.',
      }),
    );
  };
}
