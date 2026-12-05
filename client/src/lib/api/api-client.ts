import type { ApiSuccessResponse } from '@eventra/shared';
import axios, {
  AxiosHeaders,
  type AxiosError,
  type AxiosInstance,
  type AxiosRequestConfig,
  type InternalAxiosRequestConfig,
} from 'axios';

import { clientEnv } from '../env';

import { normalizeApiError } from './api-error';

/**
 * Connects the API client to the auth store without importing it (avoids a
 * dependency cycle). The access token lives only in memory; the refresh token
 * is an HTTP-only cookie the browser sends to /auth/refresh by itself.
 */
export interface AuthBridge {
  getAccessToken: () => string | null;
  /** Obtains a new access token via the refresh cookie; resolves null on failure. */
  refreshAccessToken: () => Promise<string | null>;
  /** Called when refreshing failed: the session is over. */
  onSessionExpired: () => void;
}

let authBridge: AuthBridge | null = null;

export function registerAuthBridge(bridge: AuthBridge | null): void {
  authBridge = bridge;
}

interface RetriableConfig extends InternalAxiosRequestConfig {
  _retried?: boolean;
  /** Skip the 401 -> refresh -> retry flow (used by the auth endpoints themselves). */
  skipAuthRefresh?: boolean;
}

declare module 'axios' {
  interface AxiosRequestConfig {
    skipAuthRefresh?: boolean;
  }
}

/** Error codes from the API that mean "get a new access token and try again". */
const REFRESHABLE_CODES = new Set(['ACCESS_TOKEN_EXPIRED', 'UNAUTHENTICATED']);

let refreshInFlight: Promise<string | null> | null = null;

/**
 * Single-flight refresh: concurrent 401s share one refresh request instead of
 * each rotating the refresh token (which would trip reuse detection).
 */
function refreshOnce(bridge: AuthBridge): Promise<string | null> {
  refreshInFlight ??= bridge.refreshAccessToken().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

export function createApiClient(baseURL: string): AxiosInstance {
  const client = axios.create({
    baseURL,
    timeout: 15_000,
    // Sends the HTTP-only refresh cookie to the API origin (CORS allows credentials).
    withCredentials: true,
    headers: {
      Accept: 'application/json',
      // Custom header: browsers only send it cross-origin after a CORS preflight,
      // which the API grants solely to the Eventra client origin (CSRF defence).
      'X-Requested-With': 'XMLHttpRequest',
    },
  });

  client.interceptors.request.use((config) => {
    const token = authBridge?.getAccessToken();
    if (token) {
      config.headers = AxiosHeaders.from(config.headers);
      config.headers.set('Authorization', `Bearer ${token}`);
    }
    return config;
  });

  client.interceptors.response.use(undefined, async (error: AxiosError) => {
    const apiError = normalizeApiError(error);
    const config = error.config as RetriableConfig | undefined;

    const shouldRefresh =
      apiError.status === 401 &&
      REFRESHABLE_CODES.has(apiError.code) &&
      authBridge !== null &&
      config !== undefined &&
      !config._retried &&
      !config.skipAuthRefresh;

    if (!shouldRefresh) throw apiError;

    const bridge = authBridge as AuthBridge;
    const newToken = await refreshOnce(bridge);
    if (!newToken) {
      bridge.onSessionExpired();
      throw apiError;
    }

    config._retried = true;
    config.headers.set('Authorization', `Bearer ${newToken}`);
    return client.request(config);
  });

  return client;
}

export const apiClient = createApiClient(clientEnv.apiBaseUrl);

/** Request helpers that unwrap the success envelope and return `data`. */
async function request<T>(config: AxiosRequestConfig): Promise<T> {
  const response = await apiClient.request<ApiSuccessResponse<T>>(config);
  return response.data.data;
}

/** Like `request` but keeps the full envelope (message, pagination meta). */
export async function requestEnvelope<T>(
  config: AxiosRequestConfig,
): Promise<ApiSuccessResponse<T>> {
  const response = await apiClient.request<ApiSuccessResponse<T>>(config);
  return response.data;
}

/**
 * Pass `signal` (TanStack Query provides one) to cancel requests when a
 * component unmounts or a query is superseded.
 */
export const api = {
  get: <T>(url: string, config?: AxiosRequestConfig) =>
    request<T>({ ...config, method: 'GET', url }),
  post: <T>(url: string, data?: unknown, config?: AxiosRequestConfig) =>
    request<T>({ ...config, method: 'POST', url, data }),
  put: <T>(url: string, data?: unknown, config?: AxiosRequestConfig) =>
    request<T>({ ...config, method: 'PUT', url, data }),
  patch: <T>(url: string, data?: unknown, config?: AxiosRequestConfig) =>
    request<T>({ ...config, method: 'PATCH', url, data }),
  delete: <T>(url: string, config?: AxiosRequestConfig) =>
    request<T>({ ...config, method: 'DELETE', url }),
};
