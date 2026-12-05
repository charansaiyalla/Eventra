import type { ApiSuccessResponse, ReadinessStatus } from '@eventra/shared';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import type { InfrastructureConfig } from '../../src/config/infrastructure.config.js';
import { MongoDatabase } from '../../src/infrastructure/database/mongo.connection.js';
import { Infrastructure } from '../../src/infrastructure/infrastructure.js';
import { AppLifecycle } from '../../src/infrastructure/lifecycle/app-lifecycle.js';
import { logger } from '../../src/infrastructure/logging/logger.js';
import { buildTestConfig } from '../helpers/test-app.js';

import {
  UNREACHABLE_MONGODB_URI,
  UNREACHABLE_REDIS_URL,
  testInfrastructureConfig,
} from './helpers/infra-env.js';

const opened: Infrastructure[] = [];

/** Real Infrastructure wired into a real app; each test gets its own connections. */
async function setup(config: InfrastructureConfig, { connect = true } = {}) {
  const lifecycle = new AppLifecycle();
  const infrastructure = new Infrastructure(config, logger, {
    mongo: new MongoDatabase({
      config: config.mongo,
      logger,
      connection: mongoose.createConnection(),
    }),
  });
  infrastructure.registerWith(lifecycle);
  opened.push(infrastructure);
  if (connect) await infrastructure.connect();
  return { app: createApp({ config: buildTestConfig(), lifecycle }), lifecycle, infrastructure };
}

const readiness = (body: unknown) => (body as ApiSuccessResponse<ReadinessStatus>).data;

afterEach(async () => {
  for (const infrastructure of opened.splice(0)) {
    await infrastructure.mongo.disconnect();
    await infrastructure.redis.disconnect();
  }
});

describe('readiness with real infrastructure', () => {
  it('is ready when MongoDB and Redis are both available', async () => {
    const { app } = await setup(testInfrastructureConfig());

    const res = await request(app).get('/api/v1/ready').expect(200);
    const data = readiness(res.body);

    expect(data.status).toBe('ready');
    expect(data.dependencies.mongodb).toMatchObject({ status: 'up', critical: true });
    expect(data.dependencies.redis).toMatchObject({ status: 'up', critical: true });
  });

  it('is not ready (503) when required Redis is down, without leaking connection details', async () => {
    const { app, infrastructure } = await setup(
      testInfrastructureConfig({ redis: { url: UNREACHABLE_REDIS_URL, maxReconnectAttempts: 0 } }),
      { connect: false },
    );
    await infrastructure.mongo.connect();

    const res = await request(app).get('/api/v1/ready').expect(503);
    const data = readiness(res.body);

    expect(data.status).toBe('not_ready');
    expect(data.dependencies.mongodb?.status).toBe('up');
    expect(data.dependencies.redis).toMatchObject({ status: 'down', critical: true });
    expect(res.text).not.toMatch(/127\.0\.0\.1|6399|redis:\/\/|mongodb:\/\//);
  });

  it('stays ready when optional Redis is down, but still reports it', async () => {
    const { app } = await setup(
      testInfrastructureConfig({
        redis: { url: UNREACHABLE_REDIS_URL, required: false, maxReconnectAttempts: 0 },
      }),
    );

    const res = await request(app).get('/api/v1/ready').expect(200);
    const data = readiness(res.body);

    expect(data.status).toBe('ready');
    expect(data.dependencies.redis).toMatchObject({ status: 'down', critical: false });
  });

  it('is not ready when MongoDB is down, while liveness stays healthy', async () => {
    const { app } = await setup(
      testInfrastructureConfig({ mongo: { uri: UNREACHABLE_MONGODB_URI } }),
      { connect: false },
    );

    const ready = await request(app).get('/api/v1/ready').expect(503);
    expect(readiness(ready.body).dependencies.mongodb).toMatchObject({
      status: 'down',
      error: 'MongoDB is disconnected',
    });

    await request(app).get('/api/v1/health').expect(200);
  });
});

describe('Infrastructure startup and shutdown', () => {
  it('refuses to start when required Redis is unavailable', async () => {
    const { infrastructure } = await setup(
      testInfrastructureConfig({ redis: { url: UNREACHABLE_REDIS_URL, maxReconnectAttempts: 0 } }),
      { connect: false },
    );

    await expect(infrastructure.connect()).rejects.toThrow('Redis is unavailable');
  });

  it('starts with optional Redis unavailable', async () => {
    const { infrastructure } = await setup(
      testInfrastructureConfig({
        redis: { url: UNREACHABLE_REDIS_URL, required: false, maxReconnectAttempts: 0 },
      }),
      { connect: false },
    );

    await expect(infrastructure.connect()).resolves.toBeUndefined();
    expect(infrastructure.mongo.isConnected).toBe(true);
  });

  it('refuses to start when MongoDB is unavailable', async () => {
    const { infrastructure } = await setup(
      testInfrastructureConfig({
        mongo: { uri: UNREACHABLE_MONGODB_URI, serverSelectionTimeoutMs: 500 },
      }),
      { connect: false },
    );

    await expect(infrastructure.connect()).rejects.toThrow('MongoDB is unavailable');
    expect(infrastructure.redis.status).toBe('disconnected'); // never attempted
  });

  it('closes MongoDB and Redis through the shutdown hooks', async () => {
    const { lifecycle, infrastructure } = await setup(testInfrastructureConfig());
    expect(infrastructure.mongo.isConnected).toBe(true);
    expect(infrastructure.redis.isConnected).toBe(true);

    const failures: string[] = [];
    lifecycle.beginShutdown();
    await lifecycle.runShutdownHooks((hook) => failures.push(hook.name));

    expect(failures).toEqual([]);
    expect(infrastructure.mongo.status).toBe('disconnected');
    expect(infrastructure.redis.status).toBe('closed');
  });
});
