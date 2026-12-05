export interface AppErrorOptions {
  statusCode: number;
  /** Stable, machine-readable code, e.g. `EVENT_NOT_FOUND`. */
  code: string;
  /** Safe to show to API clients. Never include secrets or internal details. */
  message: string;
  /** Optional structured, client-safe details (e.g. validation issues). */
  details?: unknown;
  /**
   * Operational errors are expected failures (bad input, missing resource).
   * Non-operational ones indicate a bug and are logged as errors. Defaults to
   * true for 4xx and false for 5xx.
   */
  isOperational?: boolean;
  /** Underlying error, kept for logs only. */
  cause?: unknown;
}

/**
 * The single error type for anticipated failures. Throw it (or pass it to
 * `next`) from anywhere; the error middleware turns it into a response.
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;
  readonly isOperational: boolean;

  constructor({ statusCode, code, message, details, isOperational, cause }: AppErrorOptions) {
    super(message, { cause });
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = isOperational ?? statusCode < 500;
  }

  static badRequest(message: string, code = 'BAD_REQUEST', details?: unknown): AppError {
    return new AppError({ statusCode: 400, code, message, details });
  }

  static notFound(message = 'Resource not found', code = 'NOT_FOUND'): AppError {
    return new AppError({ statusCode: 404, code, message });
  }

  static conflict(message: string, code = 'CONFLICT'): AppError {
    return new AppError({ statusCode: 409, code, message });
  }

  static internal(message = 'An unexpected error occurred', cause?: unknown): AppError {
    return new AppError({ statusCode: 500, code: 'INTERNAL_SERVER_ERROR', message, cause });
  }
}
