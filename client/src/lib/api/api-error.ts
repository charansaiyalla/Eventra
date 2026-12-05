import type { ApiErrorResponse } from '@eventra/shared';
import { isAxiosError, isCancel } from 'axios';

/**
 * The single error type the UI handles. Every failure from the API client
 * (server envelope, network, timeout, cancellation) is normalized into it.
 */
export class ApiError extends Error {
  /** HTTP status, or null when no response was received. */
  readonly status: number | null;
  /** Server error code (e.g. VALIDATION_ERROR) or a client-side one (NETWORK_ERROR, ...). */
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(options: {
    message: string;
    status: number | null;
    code: string;
    details?: unknown;
    requestId?: string;
    cause?: unknown;
  }) {
    super(options.message, { cause: options.cause });
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
    this.requestId = options.requestId;
  }

  get isCanceled(): boolean {
    return this.code === 'REQUEST_CANCELED';
  }

  get isNetworkError(): boolean {
    return this.code === 'NETWORK_ERROR' || this.code === 'TIMEOUT';
  }

  /** 4xx: retrying the same request will not help. */
  get isClientError(): boolean {
    return this.status !== null && this.status >= 400 && this.status < 500;
  }
}

function isErrorEnvelope(value: unknown): value is ApiErrorResponse {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<ApiErrorResponse>;
  return candidate.success === false && typeof candidate.error?.code === 'string';
}

export function normalizeApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;

  if (isCancel(error)) {
    return new ApiError({
      message: 'The request was canceled',
      status: null,
      code: 'REQUEST_CANCELED',
      cause: error,
    });
  }

  if (isAxiosError(error)) {
    const response = error.response;
    if (response && isErrorEnvelope(response.data)) {
      return new ApiError({
        message: response.data.message,
        status: response.status,
        code: response.data.error.code,
        details: response.data.error.details,
        requestId: response.data.meta.requestId,
        cause: error,
      });
    }
    if (response) {
      return new ApiError({
        message: 'The server returned an unexpected response',
        status: response.status,
        code: 'UNEXPECTED_RESPONSE',
        cause: error,
      });
    }
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      return new ApiError({
        message: 'The server took too long to respond. Please try again.',
        status: null,
        code: 'TIMEOUT',
        cause: error,
      });
    }
    return new ApiError({
      message: 'Unable to reach Eventra. Check your connection and try again.',
      status: null,
      code: 'NETWORK_ERROR',
      cause: error,
    });
  }

  return new ApiError({
    message: error instanceof Error ? error.message : 'Something went wrong',
    status: null,
    code: 'UNKNOWN_ERROR',
    cause: error,
  });
}

/** Message safe to show the user for any thrown value. */
export function getErrorMessage(error: unknown): string {
  return normalizeApiError(error).message;
}
