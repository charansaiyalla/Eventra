import type { ApiErrorResponse } from '@eventra/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createTestApp } from '../helpers/test-app.js';

describe('security headers', () => {
  it('sets API-appropriate security headers and hides the framework', async () => {
    const { app } = createTestApp();

    const res = await request(app).get('/api/v1/health').expect(200);

    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['content-security-policy']).toBe(
      "default-src 'none';frame-ancestors 'none';base-uri 'none';form-action 'none'",
    );
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['strict-transport-security']).toContain('max-age=');
  });
});

describe('rate limiting', () => {
  it('returns a standardized 429 with retry information once the limit is hit', async () => {
    const { app } = createTestApp({ overrides: { rateLimit: { max: 2, windowMs: 60_000 } } });
    const send = () =>
      request(app).post('/api/v1/examples/echo/my-event').send({ title: 'Hello', quantity: 1 });

    const first = await send().expect(201);
    // IETF draft-8 headers: quota 2 per 60-second window.
    expect(first.headers['ratelimit-policy']).toContain('q=2; w=60');
    expect(first.headers.ratelimit).toContain('r=1');
    await send().expect(201);

    const limited = await send().expect(429);
    const body = limited.body as ApiErrorResponse;

    expect(body.error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(body.error.details).toEqual({
      retryAfterSeconds: Number(limited.headers['retry-after']),
    });
  });

  it('never limits health and readiness probes', async () => {
    const { app } = createTestApp({ overrides: { rateLimit: { max: 1, windowMs: 60_000 } } });

    for (let i = 0; i < 5; i += 1) {
      await request(app).get('/api/v1/health').expect(200);
      await request(app).get('/api/v1/ready').expect(200);
    }
  });
});

describe('shutdown guard', () => {
  it('refuses new API requests with 503 once shutdown has begun', async () => {
    const { app, lifecycle } = createTestApp();
    lifecycle.beginShutdown();

    const res = await request(app)
      .post('/api/v1/examples/echo/my-event')
      .send({ title: 'Hello', quantity: 1 })
      .expect(503);

    expect((res.body as ApiErrorResponse).error.code).toBe('SERVICE_SHUTTING_DOWN');
    expect(res.headers.connection).toBe('close');
  });
});
