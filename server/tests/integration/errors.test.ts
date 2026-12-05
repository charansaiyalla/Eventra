import type { ApiErrorResponse } from '@eventra/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createTestApp } from '../helpers/test-app.js';

describe('error handling', () => {
  it('returns a standardized 404 for unknown routes', async () => {
    const { app } = createTestApp();

    const res = await request(app).get('/api/v1/does-not-exist').expect(404);
    const body = res.body as ApiErrorResponse;

    expect(body).toEqual({
      success: false,
      message: 'Route GET /api/v1/does-not-exist not found',
      error: { code: 'ROUTE_NOT_FOUND' },
      meta: { requestId: res.headers['x-request-id'] },
    });
  });

  it('returns a standardized 400 for malformed JSON', async () => {
    const { app } = createTestApp();

    const res = await request(app)
      .post('/api/v1/examples/echo/my-event')
      .set('Content-Type', 'application/json')
      .send('{"title": "Broken"')
      .expect(400);

    expect(res.body).toMatchObject({
      success: false,
      message: 'Request body contains invalid JSON',
      error: { code: 'INVALID_JSON' },
    });
  });

  it('returns 413 when the JSON body exceeds the limit', async () => {
    const { app } = createTestApp();

    const res = await request(app)
      .post('/api/v1/examples/echo/my-event')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ title: 'x'.repeat(200 * 1024) }))
      .expect(413);

    expect((res.body as ApiErrorResponse).error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('hides internal details of unexpected errors in production', async () => {
    const { app } = createTestApp({
      env: { NODE_ENV: 'production' },
      // Example routes are dev-only; enable them here just to trigger a failure.
      overrides: { enableExampleRoutes: true },
    });

    const res = await request(app).get('/api/v1/examples/failure').expect(500);
    const body = res.body as ApiErrorResponse;

    expect(body).toEqual({
      success: false,
      message: 'An unexpected error occurred',
      error: { code: 'INTERNAL_SERVER_ERROR' },
      meta: { requestId: res.headers['x-request-id'] },
    });
    expect(res.text).not.toContain('internal detail');
    expect(res.text).not.toContain('at ');
  });

  it('includes the original message and stack trace outside production', async () => {
    const { app } = createTestApp({ env: { NODE_ENV: 'development' } });

    const res = await request(app).get('/api/v1/examples/failure').expect(500);
    const body = res.body as ApiErrorResponse;

    expect(body.message).toContain('Simulated failure');
    expect(body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(body.error.stack).toContain('examples.routes');
  });

  it('does not mount the example routes in production', async () => {
    const { app } = createTestApp({ env: { NODE_ENV: 'production' } });

    await request(app).get('/api/v1/examples/failure').expect(404);
  });
});
