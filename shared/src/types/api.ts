/** Envelope returned by every successful API response. */
export interface ApiSuccessResponse<TData> {
  success: true;
  data: TData;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

/** Envelope returned by every failed API response. */
export interface ApiErrorResponse {
  success: false;
  error: ApiErrorBody;
}

export type ApiResponse<TData> = ApiSuccessResponse<TData> | ApiErrorResponse;

/**
 * Liveness of the API process itself. It intentionally says nothing about
 * downstream dependencies (MongoDB, Redis, ...), which get their own
 * readiness check once those integrations exist.
 */
export interface HealthStatus {
  status: 'ok';
  scope: 'application';
  service: string;
  environment: string;
  uptimeSeconds: number;
  timestamp: string;
}
