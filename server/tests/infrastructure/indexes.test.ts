import mongoose, { type Connection } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  applyIndexes,
  inspectIndexes,
} from '../../src/infrastructure/database/indexes/index-manager.js';
import { MongoDatabase } from '../../src/infrastructure/database/mongo.connection.js';
import { logger } from '../../src/infrastructure/logging/logger.js';

import { createProbeModel } from './fixtures/probe.model.js';
import { testInfrastructureConfig } from './helpers/infra-env.js';

describe('index management', () => {
  let connection: Connection;
  let database: MongoDatabase;
  let Probe: ReturnType<typeof createProbeModel>;

  beforeAll(async () => {
    connection = mongoose.createConnection();
    database = new MongoDatabase({
      config: testInfrastructureConfig({ mongo: { dbName: 'eventra_infra_test_indexes' } }).mongo,
      logger,
      connection,
    });
    await database.connect();
    await connection.db!.dropDatabase();
    Probe = createProbeModel(connection);
  });

  afterAll(async () => {
    await connection.db?.dropDatabase();
    await database.disconnect();
  });

  it('does not create collections or indexes when a model is compiled', async () => {
    const collections = await connection.db!.listCollections().toArray();
    expect(collections.map((c) => c.name)).not.toContain('_infrastructure_probes');
  });

  it('reports declared indexes as missing before they are applied', async () => {
    const report = await inspectIndexes([Probe]);

    expect(report.inSync).toBe(false);
    expect(report.models[0]?.missing).toEqual([expect.stringContaining('"key_unique"')]);
  });

  it('applies indexes idempotently', async () => {
    const first = await applyIndexes([Probe], { logger });
    const second = await applyIndexes([Probe], { logger });

    expect(first.inSync).toBe(true);
    expect(second.inSync).toBe(true);
    const names = (await Probe.collection.indexes()).map((i) => i.name);
    expect(names.sort()).toEqual(['_id_', 'key_unique']);
  });

  it('detects undeclared indexes and drops them only when asked', async () => {
    await Probe.collection.createIndex({ counter: -1 }, { name: 'counter_manual' });

    const drift = await inspectIndexes([Probe]);
    expect(drift.inSync).toBe(false);
    expect(drift.models[0]?.extra).toEqual(['"counter_manual"']);

    await applyIndexes([Probe], { logger });
    expect((await Probe.collection.indexes()).map((i) => i.name)).toContain('counter_manual');

    const cleaned = await applyIndexes([Probe], { logger, dropExtra: true });
    expect(cleaned.inSync).toBe(true);
    expect((await Probe.collection.indexes()).map((i) => i.name)).not.toContain('counter_manual');
  });
});
