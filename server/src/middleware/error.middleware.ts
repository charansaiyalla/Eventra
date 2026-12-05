import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

import type { AppConfig } from '../config/app.config.js';
import { buildErrorResponse } from '../utils/api-response.js';
import { AppError } from '../utils/app-error.js';
import { toValidationIssues, validationError } from '../utils/validation.js';

/** Errors raised by Express' body parser carry an HTTP `status` and a `type`. */
function isBodyParserError(err: unknown): err is Error & { status: number; type: string } {
  return (
    err instanceof Error &&
    typeof (err as { status?: unknown }).status === 'number' &&
    typeof (err as { type?: unknown }).type === 'string'
  );
}

/** Maps anything that was thrown to an AppError. Unknown errors become a generic 500. */
export function normalizeError(err: unknown): AppError {
  if (err instanceof AppError) return err;

  // A schema parsed outside the validate middleware (e.g. in a service).
  if (err instanceof ZodError) return validationError(toValidationIssues(err.issues, 'body'));

  if (isBodyParserError(err)) {
    switch (err.type) {
      case 'entity.parse.failed':
        return AppError.badRequest('Request body contains invalid JSON', 'INVALID_JSON');
      case 'entity.too.large':
        return new AppError({
          statusCode: 413,
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request body is too large',
        });
      case 'encoding.unsupported':
      case 'charset.unsupported':
        return new AppError({
          statusCode: 415,
          code: 'UNSUPPORTED_ENCODING',
          message: 'Request body encoding is not supported',
        });
      default:
        if (err.status >= 400 && err.status < 500) {
          return AppError.badRequest('The request could not be processed');
        }
    }
  }

  return AppError.internal(undefined, err);
}

/**
 * The only place that turns errors into HTTP responses. Must be registered
 * last. Express 5 forwards rejected promises from async handlers here.
 */
export function createErrorMiddleware(
  config: Pick<AppConfig, 'exposeErrorDetails'>,
): ErrorRequestHandler {
  return (err: unknown, req, res, next) => {
    if (res.headersSent) {
      // Too late to send a JSON error; let Express close the connection.
      next(err);
      return;
    }

    const appError = normalizeError(err);

    // Logged once, by the request logger when the response finishes: the error
    // code is attached to that line, and unexpected errors add the real error
    // (with stack) at level "error".
    res.locals.errorCode = appError.code;
    if (!appError.isOperational) {
      res.err = err instanceof Error ? err : new Error(String(err));
    }

    // In development, show what actually failed; in production, only the safe message.
    const showInternals = config.exposeErrorDetails && !appError.isOperational;
    const original = err instanceof Error ? err : undefined;

    const body = buildErrorResponse(
      req,
      showInternals && original ? original.message : appError.message,
      {
        code: appError.code,
        ...(appError.details !== undefined && { details: appError.details }),
        ...(showInternals && original?.stack && { stack: original.stack }),
      },
    );

    res.status(appError.statusCode).json(body);
  };
}
