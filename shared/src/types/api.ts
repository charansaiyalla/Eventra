/** Offset pagination metadata. Only list endpoints include it. */
export interface PaginationMeta {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
}

/** Metadata attached to every API response. */
export interface ApiMeta {
  /** Correlates the response with server logs; also sent as the `X-Request-Id` header. */
  requestId: string;
  pagination?: PaginationMeta;
}

/** Envelope returned by every successful API response. */
export interface ApiSuccessResponse<TData> {
  success: true;
  message: string;
  data: TData;
  meta: ApiMeta;
}

/** One field-level validation problem. Never contains the submitted value. */
export interface ValidationIssue {
  /** Which part of the request failed: `body`, `query` or `params`. */
  location: 'body' | 'query' | 'params';
  /** Dot-separated path to the field, e.g. `tickets.0.quantity`. Empty for the root. */
  path: string;
  message: string;
  code: string;
}

export interface ApiErrorBody {
  /** Stable, machine-readable error code, e.g. `VALIDATION_ERROR`. */
  code: string;
  details?: unknown;
  /** Stack trace. Only present outside production. */
  stack?: string;
}

/** Envelope returned by every failed API response. */
export interface ApiErrorResponse {
  success: false;
  message: string;
  error: ApiErrorBody;
  meta: ApiMeta;
}

export type ApiResponse<TData> = ApiSuccessResponse<TData> | ApiErrorResponse;

/** Liveness of the API process (`GET /api/v1/health`). Says nothing about dependencies. */
export interface HealthStatus {
  status: 'healthy';
  service: string;
  environment: string;
  uptimeSeconds: number;
  timestamp: string;
}

export type DependencyStatus = 'up' | 'down';

export interface DependencyCheckResult {
  status: DependencyStatus;
  /** Whether this dependency being down makes the instance not ready. */
  critical: boolean;
  responseTimeMs: number;
  /** Safe, non-sensitive reason when the check failed. */
  error?: string;
}

/** Readiness to serve traffic (`GET /api/v1/ready`). */
export interface ReadinessStatus {
  status: 'ready' | 'not_ready';
  /** State of this API process, independent of any dependency. */
  application: {
    acceptingRequests: boolean;
  };
  /** Result of each registered dependency check, keyed by name (`mongodb`, `redis`). */
  dependencies: Record<string, DependencyCheckResult>;
  timestamp: string;
}
