import type { ApiErrorResponse } from '@eventra/shared';
import type { ErrorRequestHandler } from 'express';

import { isProduction } from '../config/env.js';
import { AppError } from '../utils/app-error.js';

/** Errors raised by Express' body parser carry an HTTP status and a `type`. */
function isBodyParserError(err: unknown): err is Error & { status: number; type: string } {
  return (
    err instanceof Error &&
    typeof (err as { status?: unknown }).status === 'number' &&
    typeof (err as { type?: unknown }).type === 'string'
  );
}

function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;

  if (isBodyParserError(err)) {
    if (err.type === 'entity.parse.failed') {
      return new AppError(400, 'INVALID_JSON', 'Request body contains invalid JSON');
    }
    if (err.type === 'entity.too.large') {
      return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    }
    return new AppError(err.status, 'BAD_REQUEST', err.message);
  }

  return new AppError(500, 'INTERNAL_SERVER_ERROR', 'An unexpected error occurred');
}

// Express identifies error handlers by their four-parameter signature.
export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  const appError = toAppError(err);

  if (appError.statusCode >= 500) {
    req.log.error({ err }, 'Unhandled request error');
  } else {
    req.log.warn({ code: appError.code }, appError.message);
  }

  const message =
    appError.statusCode >= 500 && !isProduction && err instanceof Error
      ? err.message
      : appError.message;

  const body: ApiErrorResponse = {
    success: false,
    error: {
      code: appError.code,
      message,
      ...(appError.details !== undefined && { details: appError.details }),
    },
  };

  res.status(appError.statusCode).json(body);
};
