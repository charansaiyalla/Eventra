import {
  AxiosError,
  AxiosHeaders,
  type AxiosAdapter,
  type InternalAxiosRequestConfig,
} from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { shouldRetry } from '@/app/query-client';

import { createApiClient, registerAuthBridge } from './api-client';
import { ApiError, normalizeApiError } from './api-error';

type Responder = (config: InternalAxiosRequestConfig) => { status: number; data: unknown };

/** An axios instance whose network layer is a function: no real HTTP. */
function clientWith(responder: Responder) {
  const client = createApiClient('http://api.test/api/v1');
  const adapter: AxiosAdapter = (config) => {
    if (config.signal && (config.signal as AbortSignal).aborted) {
      return Promise.reject(new AxiosError('canceled', AxiosError.ERR_CANCELED, config));
    }
    const { status, data } = responder(config);
    const response = { status, statusText: '', headers: {}, config, data };
    return status >= 400
      ? Promise.reject(new AxiosError('failed', 'ERR_BAD_RESPONSE', config, undefined, response))
      : Promise.resolve(response);
  };
  client.defaults.adapter = adapter;
  return client;
}

const errorEnvelope = (code: string, message: string) => ({
  success: false,
  message,
  error: { code },
  meta: { requestId: 'req-123' },
});

const ok = (data: unknown) => ({
  status: 200,
  data: { success: true, message: 'ok', data, meta: { requestId: 'r' } },
});

afterEach(() => registerAuthBridge(null));

describe('error normalization', () => {
  it('maps the API error envelope to ApiError', async () => {
    const client = clientWith(() => ({
      status: 422,
      data: errorEnvelope('VALIDATION_ERROR', 'Bad input'),
    }));

    const error = await client.get('/x').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 422,
      code: 'VALIDATION_ERROR',
      message: 'Bad input',
      requestId: 'req-123',
    });
    expect((error as ApiError).isClientError).toBe(true);
  });

  it('maps a missing response to NETWORK_ERROR', () => {
    const error = normalizeApiError(new AxiosError('Network Error', 'ERR_NETWORK'));
    expect(error.code).toBe('NETWORK_ERROR');
    expect(error.status).toBeNull();
    expect(error.isNetworkError).toBe(true);
  });

  it('maps timeouts and non-envelope responses', () => {
    expect(normalizeApiError(new AxiosError('timeout', 'ECONNABORTED')).code).toBe('TIMEOUT');
    const html = new AxiosError('x', 'ERR_BAD_RESPONSE', undefined, undefined, {
      status: 502,
      statusText: '',
      headers: {},
      config: { headers: new AxiosHeaders() },
      data: '<html>Bad gateway</html>',
    });
    expect(normalizeApiError(html)).toMatchObject({ status: 502, code: 'UNEXPECTED_RESPONSE' });
  });

  it('supports request cancellation through AbortSignal', async () => {
    const client = clientWith(() => ok({}));
    const controller = new AbortController();
    controller.abort();

    const error = await client.get('/x', { signal: controller.signal }).catch((e: unknown) => e);

    expect((error as ApiError).isCanceled).toBe(true);
    expect(shouldRetry(0, error)).toBe(false);
  });
});

describe('request headers', () => {
  it('sends the CSRF header and the in-memory access token', async () => {
    const seen: InternalAxiosRequestConfig[] = [];
    const client = clientWith((config) => {
      seen.push(config);
      return ok({});
    });
    registerAuthBridge({
      getAccessToken: () => 'access-1',
      refreshAccessToken: vi.fn(),
      onSessionExpired: vi.fn(),
    });

    await client.get('/me');

    expect(seen[0]?.headers.get('X-Requested-With')).toBe('XMLHttpRequest');
    expect(seen[0]?.headers.get('Authorization')).toBe('Bearer access-1');
    expect(seen[0]?.withCredentials).toBe(true);
  });

  it('omits Authorization when signed out', async () => {
    const seen: InternalAxiosRequestConfig[] = [];
    const client = clientWith((config) => {
      seen.push(config);
      return ok({});
    });

    await client.get('/public');

    expect(seen[0]?.headers.get('Authorization')).toBeUndefined();
  });
});

describe('access-token refresh', () => {
  it('refreshes once for concurrent 401s and retries every request with the new token', async () => {
    let token = 'expired';
    const refreshAccessToken = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      token = 'fresh';
      return token;
    });
    registerAuthBridge({
      getAccessToken: () => token,
      refreshAccessToken,
      onSessionExpired: vi.fn(),
    });

    const client = clientWith((config) =>
      config.headers.get('Authorization') === 'Bearer fresh'
        ? ok({ path: config.url })
        : { status: 401, data: errorEnvelope('ACCESS_TOKEN_EXPIRED', 'Expired') },
    );

    const results = await Promise.all([client.get('/a'), client.get('/b'), client.get('/c')]);

    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(results.map((r) => (r.data as { data: { path: string } }).data.path)).toEqual([
      '/a',
      '/b',
      '/c',
    ]);
  });

  it('ends the session when refreshing fails', async () => {
    const onSessionExpired = vi.fn();
    registerAuthBridge({
      getAccessToken: () => 'expired',
      refreshAccessToken: vi.fn().mockResolvedValue(null),
      onSessionExpired,
    });
    const client = clientWith(() => ({
      status: 401,
      data: errorEnvelope('ACCESS_TOKEN_EXPIRED', 'Expired'),
    }));

    const error = await client.get('/me').catch((e: unknown) => e);

    expect((error as ApiError).status).toBe(401);
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });

  it('does not refresh for other 401/403 codes or opted-out requests', async () => {
    const refreshAccessToken = vi.fn();
    registerAuthBridge({
      getAccessToken: () => 't',
      refreshAccessToken,
      onSessionExpired: vi.fn(),
    });

    const forbidden = clientWith(() => ({ status: 403, data: errorEnvelope('FORBIDDEN', 'No') }));
    await forbidden.get('/x').catch(() => undefined);
    const badLogin = clientWith(() => ({
      status: 401,
      data: errorEnvelope('INVALID_CREDENTIALS', 'No'),
    }));
    await badLogin.post('/auth/login').catch(() => undefined);
    const optedOut = clientWith(() => ({
      status: 401,
      data: errorEnvelope('UNAUTHENTICATED', 'No'),
    }));
    await optedOut
      .post('/auth/refresh', undefined, { skipAuthRefresh: true })
      .catch(() => undefined);

    expect(refreshAccessToken).not.toHaveBeenCalled();
  });
});

describe('query retry policy', () => {
  it('retries transient failures at most twice and never client errors', () => {
    const network = normalizeApiError(new AxiosError('x', 'ERR_NETWORK'));
    const notFound = new ApiError({ message: 'x', status: 404, code: 'NOT_FOUND' });

    expect(shouldRetry(0, network)).toBe(true);
    expect(shouldRetry(2, network)).toBe(false);
    expect(shouldRetry(0, notFound)).toBe(false);
  });
});
