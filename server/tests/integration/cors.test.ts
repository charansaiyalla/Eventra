import type { ApiErrorResponse } from '@eventra/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { TEST_CLIENT_URL, createTestApp } from '../helpers/test-app.js';

describe('CORS', () => {
  it('allows the configured client origin with credentials', async () => {
    const { app } = createTestApp();

    const res = await request(app).get('/api/v1/health').set('Origin', TEST_CLIENT_URL).expect(200);

    expect(res.headers['access-control-allow-origin']).toBe(TEST_CLIENT_URL);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-expose-headers']).toContain('X-Request-Id');
    expect(res.headers.vary).toContain('Origin');
  });

  it('answers preflight requests for the allowed origin', async () => {
    const { app } = createTestApp();

    const res = await request(app)
      .options('/api/v1/examples/echo/my-event')
      .set('Origin', TEST_CLIENT_URL)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Content-Type, Authorization, X-Requested-With')
      .expect(204);

    expect(res.headers['access-control-allow-origin']).toBe(TEST_CLIENT_URL);
    expect(res.headers['access-control-allow-methods']).toContain('POST');
    expect(res.headers['access-control-allow-headers']).toContain('Authorization');
    expect(res.headers['access-control-allow-headers']).toContain('X-Requested-With');
  });

  it('rejects other origins with a standardized 403 and no CORS headers', async () => {
    const { app } = createTestApp();

    const res = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'https://evil.example.com')
      .expect(403);

    expect((res.body as ApiErrorResponse).error.code).toBe('CORS_ORIGIN_DENIED');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects preflight requests from other origins', async () => {
    const { app } = createTestApp();

    const res = await request(app)
      .options('/api/v1/health')
      .set('Origin', 'http://localhost:9999')
      .set('Access-Control-Request-Method', 'GET')
      .expect(403);

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('never answers with a wildcard origin', async () => {
    const { app } = createTestApp();

    const res = await request(app).get('/api/v1/health').expect(200);

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
