import axios from 'axios';

import { clientEnv } from './env';

/**
 * Shared HTTP client for the Eventra API. Authentication (tokens, refresh
 * handling) is added by the auth module; keep this file free of it until then.
 */
export const apiClient = axios.create({
  baseURL: clientEnv.apiBaseUrl,
  timeout: 15_000,
  withCredentials: true,
  headers: { Accept: 'application/json' },
});
