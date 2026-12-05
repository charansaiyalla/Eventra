import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createTestApp } from '../helpers/test-app.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('request ID', () => {
  it('generates a UUID and returns it in the header and response meta', async () => {
    const { app } = createTestApp();

    const res = await request(app).get('/api/v1/health').expect(200);

    expect(res.headers['x-request-id']).toMatch(UUID);
    expect((res.body as { meta: { requestId: string } }).meta.requestId).toBe(
      res.headers['x-request-id'],
    );
  });

  it('includes the request ID on error responses', async () => {
    const { app } = createTestApp();

    const res = await request(app).get('/api/v1/nope').expect(404);

    expect(res.headers['x-request-id']).toMatch(UUID);
    expect((res.body as { meta: { requestId: string } }).meta.requestId).toBe(
      res.headers['x-request-id'],
    );
  });

  it('propagates a well-formed incoming request ID', async () => {
    const { app } = createTestApp();
    const incoming = 'lb-7f3a9c21-trace.42';

    const res = await request(app).get('/api/v1/health').set('X-Request-Id', incoming).expect(200);

    expect(res.headers['x-request-id']).toBe(incoming);
  });

  it.each([
    ['too short', 'abc'],
    ['unsafe characters', 'abc123<script>alert(1)</script>'],
    ['too long', 'a'.repeat(200)],
  ])('replaces an incoming ID that is %s', async (_label, incoming) => {
    const { app } = createTestApp();

    const res = await request(app).get('/api/v1/health').set('X-Request-Id', incoming).expect(200);

    expect(res.headers['x-request-id']).toMatch(UUID);
  });
});
