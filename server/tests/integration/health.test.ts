import type { ApiSuccessResponse, HealthStatus, ReadinessStatus } from '@eventra/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { DependencyUnavailableError } from '../../src/infrastructure/dependency-error.js';
import { createTestApp } from '../helpers/test-app.js';

describe('GET /api/v1/health', () => {
  it('reports the application as healthy using the standard envelope', async () => {
    const { app } = createTestApp();

    const res = await request(app).get('/api/v1/health').expect(200);
    const body = res.body as ApiSuccessResponse<HealthStatus>;

    expect(body.success).toBe(true);
    expect(body.message).toBe('Eventra API is healthy');
    expect(body.data).toMatchObject({
      status: 'healthy',
      service: 'eventra-api',
      environment: 'test',
    });
    expect(Number.isNaN(Date.parse(body.data.timestamp))).toBe(false);
    expect(body.meta.requestId).toBe(res.headers['x-request-id']);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('answers 405 with an Allow header for unsupported methods', async () => {
    const { app } = createTestApp();

    const res = await request(app).post('/api/v1/health').expect(405);

    expect(res.headers.allow).toBe('GET, HEAD');
    expect(res.body).toMatchObject({ success: false, error: { code: 'METHOD_NOT_ALLOWED' } });
  });

  it('stays live during shutdown', async () => {
    const { app, lifecycle } = createTestApp();
    lifecycle.beginShutdown();

    await request(app).get('/api/v1/health').expect(200);
  });
});

describe('GET /api/v1/ready', () => {
  it('is ready with no dependency checks and claims nothing about dependencies', async () => {
    const { app } = createTestApp();

    const res = await request(app).get('/api/v1/ready').expect(200);
    const body = res.body as ApiSuccessResponse<ReadinessStatus>;

    expect(body.data.status).toBe('ready');
    expect(body.data.application).toEqual({ acceptingRequests: true });
    expect(body.data.dependencies).toEqual({});
  });

  it('reports each registered dependency check', async () => {
    const { app, lifecycle } = createTestApp();
    lifecycle.registerReadinessCheck({ name: 'cache', check: () => Promise.resolve() });

    const res = await request(app).get('/api/v1/ready').expect(200);
    const body = res.body as ApiSuccessResponse<ReadinessStatus>;

    expect(body.data.dependencies.cache?.status).toBe('up');
  });

  it('returns 503 not_ready when a dependency check fails', async () => {
    const { app, lifecycle } = createTestApp();
    lifecycle.registerReadinessCheck({ name: 'cache', check: () => Promise.resolve() });
    lifecycle.registerReadinessCheck({
      name: 'database',
      check: () => Promise.reject(new DependencyUnavailableError('database is disconnected')),
    });

    const res = await request(app).get('/api/v1/ready').expect(503);
    const body = res.body as ApiSuccessResponse<ReadinessStatus>;

    expect(body.data.status).toBe('not_ready');
    expect(body.data.application.acceptingRequests).toBe(true);
    expect(body.data.dependencies.database).toMatchObject({
      status: 'down',
      critical: true,
      error: 'database is disconnected',
    });
    expect(body.data.dependencies.cache?.status).toBe('up');
  });

  it('never exposes raw dependency error messages', async () => {
    const { app, lifecycle } = createTestApp();
    lifecycle.registerReadinessCheck({
      name: 'database',
      check: () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.12:27017')),
    });

    const res = await request(app).get('/api/v1/ready').expect(503);

    expect(res.text).not.toContain('10.0.0.12');
    expect(
      (res.body as ApiSuccessResponse<ReadinessStatus>).data.dependencies.database?.error,
    ).toBe('check failed');
  });

  it('stays ready when only a non-critical dependency is down', async () => {
    const { app, lifecycle } = createTestApp();
    lifecycle.registerReadinessCheck({
      name: 'cache',
      critical: false,
      check: () => Promise.reject(new DependencyUnavailableError('cache is down')),
    });

    const res = await request(app).get('/api/v1/ready').expect(200);
    const body = res.body as ApiSuccessResponse<ReadinessStatus>;

    expect(body.data.status).toBe('ready');
    expect(body.data.dependencies.cache).toMatchObject({ status: 'down', critical: false });
  });

  it('returns 503 not_ready once shutdown has begun', async () => {
    const { app, lifecycle } = createTestApp();
    lifecycle.beginShutdown();

    const res = await request(app).get('/api/v1/ready').expect(503);
    const body = res.body as ApiSuccessResponse<ReadinessStatus>;

    expect(body.data.status).toBe('not_ready');
    expect(body.data.application.acceptingRequests).toBe(false);
  });
});
