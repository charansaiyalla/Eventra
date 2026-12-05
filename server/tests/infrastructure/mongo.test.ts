import mongoose, { type Connection } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { MongoDatabase } from '../../src/infrastructure/database/mongo.connection.js';
import { DependencyUnavailableError } from '../../src/infrastructure/dependency-error.js';
import { logger } from '../../src/infrastructure/logging/logger.js';

import { createProbeModel } from './fixtures/probe.model.js';
import { UNREACHABLE_MONGODB_URI, testInfrastructureConfig } from './helpers/infra-env.js';

describe('MongoDatabase', () => {
  let connection: Connection;
  let database: MongoDatabase;

  beforeAll(async () => {
    connection = mongoose.createConnection();
    database = new MongoDatabase({ config: testInfrastructureConfig().mongo, logger, connection });
    await database.connect();
  });

  afterAll(async () => {
    await connection.db?.dropDatabase();
    await database.disconnect();
  });

  it('connects to the replica set and reports connected', async () => {
    expect(database.status).toBe('connected');
    expect(database.isConnected).toBe(true);
    await expect(database.ping()).resolves.toBeUndefined();

    const hello = await connection.db!.command({ hello: 1 });
    expect(hello.setName).toBe('rs0');
    expect(connection.db!.databaseName).toBe('eventra_infra_test');
  });

  it('never opens a second connection for repeated or concurrent connect() calls', async () => {
    const isolated = mongoose.createConnection();
    const openUri = vi.spyOn(isolated, 'openUri');
    const db = new MongoDatabase({
      config: testInfrastructureConfig().mongo,
      logger,
      connection: isolated,
    });

    await Promise.all([db.connect(), db.connect(), db.connect()]);
    await db.connect();

    expect(openUri).toHaveBeenCalledTimes(1);
    await db.disconnect();
  });

  it('reports disconnected before connecting and after disconnecting', async () => {
    const isolated = mongoose.createConnection();
    const db = new MongoDatabase({
      config: testInfrastructureConfig().mongo,
      logger,
      connection: isolated,
    });

    expect(db.status).toBe('disconnected');
    await expect(db.ping()).rejects.toThrow('MongoDB is disconnected');

    await db.connect();
    expect(db.status).toBe('connected');

    await db.disconnect();
    expect(db.status).toBe('disconnected');
    await db.disconnect(); // idempotent
  });

  it('retries with backoff and then fails startup with a safe error', async () => {
    const isolated = mongoose.createConnection();
    const openUri = vi.spyOn(isolated, 'openUri');
    const db = new MongoDatabase({
      config: testInfrastructureConfig({
        mongo: {
          uri: UNREACHABLE_MONGODB_URI,
          serverSelectionTimeoutMs: 500,
          startupRetries: 2,
        },
      }).mongo,
      logger,
      connection: isolated,
    });

    const error = await db.connect().catch((err: unknown) => err);

    expect(error).toBeInstanceOf(DependencyUnavailableError);
    expect((error as Error).message).toBe('MongoDB is unavailable after 3 connection attempt(s)');
    expect((error as Error).message).not.toContain('27999');
    expect(openUri).toHaveBeenCalledTimes(3);
    expect(db.status).toBe('disconnected');
  });

  describe('models and schema conventions', () => {
    it('creates and retrieves documents with timestamps and id-based JSON', async () => {
      const Probe = createProbeModel(connection);
      await Probe.createCollection();

      const created = await Probe.create({ key: '  alpha  ', counter: 2 });
      const found = await Probe.findById(created._id).orFail();

      expect(found.key).toBe('alpha'); // trimmed by schema
      expect(found.createdAt).toBeInstanceOf(Date);
      expect(found.updatedAt).toBeInstanceOf(Date);

      const json = found.toJSON() as Record<string, unknown>;
      expect(json.id).toBe(created._id.toString());
      expect(json).not.toHaveProperty('_id');
      expect(json).not.toHaveProperty('__v');
    });

    it('drops unknown fields on write', async () => {
      const Probe = createProbeModel(connection);
      const created = new Probe({ key: 'beta' });
      created.set('isAdmin', true); // not in the schema
      await created.save();

      const raw = await Probe.collection.findOne({ _id: created._id });
      expect(raw).not.toHaveProperty('isAdmin');
    });

    it('rejects queries on fields that are not in the schema', async () => {
      const Probe = createProbeModel(connection);

      await expect(Probe.findOne({ kee: 'alpha' })).rejects.toThrow(/not in schema/i);
    });

    it('rejects filters containing undefined instead of matching everything', async () => {
      const Probe = createProbeModel(connection);
      const missingKey: string | undefined = undefined;

      await expect(Probe.findOne({ key: missingKey })).rejects.toThrow(
        'filter value at "key" is undefined',
      );
      await expect(Probe.deleteMany({ $or: [{ key: missingKey }] })).rejects.toThrow(
        'filter value at "$or[0].key" is undefined',
      );
      expect(await Probe.countDocuments()).toBeGreaterThan(0); // nothing was deleted
    });

    it('applies validators to updates', async () => {
      const Probe = createProbeModel(connection);

      await expect(Probe.updateOne({ key: 'alpha' }, { $set: { counter: -1 } })).rejects.toThrow(
        /counter/,
      );
    });

    it('fails fast instead of buffering when disconnected', async () => {
      const isolated = mongoose.createConnection();
      const Probe = createProbeModel(isolated);

      await expect(Probe.findOne({ key: 'alpha' })).rejects.toThrow();
    });
  });
});
