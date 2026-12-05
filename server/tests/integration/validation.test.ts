import type { ApiErrorResponse, ApiSuccessResponse, ValidationIssue } from '@eventra/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createTestApp } from '../helpers/test-app.js';

describe('request validation', () => {
  it('rejects invalid params, query and body together with field-level details', async () => {
    const { app } = createTestApp();

    const res = await request(app)
      .post('/api/v1/examples/echo/NOT_VALID')
      .query({ verbose: 'maybe' })
      .send({ title: 'secret-value-xy', quantity: 99 })
      .expect(400);
    const body = res.body as ApiErrorResponse;

    expect(body.message).toBe('A validation error occurred');
    expect(body.error.code).toBe('VALIDATION_ERROR');

    const details = body.error.details as ValidationIssue[];
    expect(details.map(({ location, path }) => `${location}:${path}`).sort()).toEqual([
      'body:quantity',
      'params:slug',
      'query:verbose',
    ]);
    for (const issue of details) {
      expect(issue.message).toEqual(expect.any(String));
      expect(issue.code).toEqual(expect.any(String));
    }
    // Submitted values are never echoed back.
    expect(res.text).not.toContain('NOT_VALID');
    expect(res.text).not.toContain('maybe');
    expect(res.text).not.toContain('secret-value-xy');
  });

  it('reports missing required fields', async () => {
    const { app } = createTestApp();

    const res = await request(app).post('/api/v1/examples/echo/my-event').send({}).expect(400);
    const paths = (res.body as ApiErrorResponse).error.details as ValidationIssue[];

    expect(paths.map((d) => d.path).sort()).toEqual(['quantity', 'title']);
  });

  it('passes parsed, typed input (with defaults and transforms) to the handler', async () => {
    const { app } = createTestApp();

    const res = await request(app)
      .post('/api/v1/examples/echo/summer-fest')
      .query({ verbose: 'true' })
      .send({ title: '  Summer Fest  ', quantity: 2 })
      .expect(201);
    const body = res.body as ApiSuccessResponse<Record<string, unknown>>;

    expect(body.success).toBe(true);
    expect(body.data).toEqual({
      slug: 'summer-fest',
      verbose: true, // "true" string transformed to boolean
      title: 'Summer Fest', // trimmed
      quantity: 2,
      tags: [], // default applied
    });
  });

  it('strips unknown body fields', async () => {
    const { app } = createTestApp();

    const res = await request(app)
      .post('/api/v1/examples/echo/summer-fest')
      .send({ title: 'Summer Fest', quantity: 1, isAdmin: true })
      .expect(201);

    expect((res.body as ApiSuccessResponse<Record<string, unknown>>).data).not.toHaveProperty(
      'isAdmin',
    );
  });
});
