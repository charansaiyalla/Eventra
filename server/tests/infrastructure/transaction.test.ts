import mongoose, { type ClientSession, type Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { MongoDatabase } from '../../src/infrastructure/database/mongo.connection.js';
import { runInTransaction } from '../../src/infrastructure/database/transaction.js';
import { logger } from '../../src/infrastructure/logging/logger.js';

import { createProbeModel } from './fixtures/probe.model.js';
import { testInfrastructureConfig } from './helpers/infra-env.js';

describe('runInTransaction (replica set)', () => {
  let connection: Connection;
  let database: MongoDatabase;
  let Probe: ReturnType<typeof createProbeModel>;

  beforeAll(async () => {
    connection = mongoose.createConnection();
    database = new MongoDatabase({ config: testInfrastructureConfig().mongo, logger, connection });
    await database.connect();
    Probe = createProbeModel(connection);
    // Collections must exist before use inside a transaction on older servers;
    // index management creates them in real deployments.
    await Probe.createCollection();
    await Probe.createIndexes();
  });

  beforeEach(async () => {
    await Probe.deleteMany({});
  });

  afterAll(async () => {
    await connection.db?.dropDatabase();
    await database.disconnect();
  });

  it('commits every write when the callback succeeds', async () => {
    const result = await runInTransaction(
      async (session) => {
        await Probe.create([{ key: 'order', counter: 1 }], { session });
        await Probe.create([{ key: 'inventory', counter: 9 }], { session });

        // Not visible outside the transaction before commit.
        expect(await Probe.countDocuments().session(null)).toBe(0);
        return 'done';
      },
      { connection },
    );

    expect(result).toBe('done');
    expect(await Probe.countDocuments()).toBe(2);
  });

  it('rolls back every write and rethrows the original error when the callback fails', async () => {
    const failure = new Error('payment step failed');

    const error = await runInTransaction(
      async (session) => {
        await Probe.create([{ key: 'order', counter: 1 }], { session });
        await Probe.updateOne({ key: 'order' }, { $inc: { counter: 1 } }, { session });
        throw failure;
      },
      { connection },
    ).catch((err: unknown) => err);

    expect(error).toBe(failure);
    expect(await Probe.countDocuments()).toBe(0);
  });

  it('rolls back when a write inside the transaction violates a unique index', async () => {
    await Probe.create({ key: 'existing' });

    await expect(
      runInTransaction(
        async (session) => {
          await Probe.create([{ key: 'new-one' }], { session });
          await Probe.create([{ key: 'existing' }], { session }); // duplicate key
        },
        { connection },
      ),
    ).rejects.toThrow(/duplicate key/);

    expect(await Probe.find().distinct('key')).toEqual(['existing']);
  });

  it('ends the session after both commit and abort', async () => {
    let committedSession: ClientSession | undefined;
    let abortedSession: ClientSession | undefined;

    await runInTransaction(
      async (session) => {
        committedSession = session;
        await Probe.create([{ key: 'a' }], { session });
      },
      { connection },
    );
    await runInTransaction(
      (session) => {
        abortedSession = session;
        return Promise.reject(new Error('abort'));
      },
      { connection },
    ).catch(() => undefined);

    // endSession() is asynchronous; give it a tick to settle.
    await new Promise((resolve) => setImmediate(resolve));
    expect(committedSession?.hasEnded).toBe(true);
    expect(abortedSession?.hasEnded).toBe(true);
    expect(committedSession?.inTransaction()).toBe(false);
  });

  it('retries the callback on a TransientTransactionError and then commits', async () => {
    let attempts = 0;

    await runInTransaction(
      async (session) => {
        attempts += 1;
        await Probe.create([{ key: `attempt-${attempts}` }], { session });
        if (attempts === 1) {
          const transient = new mongoose.mongo.MongoServerError({
            message: 'simulated write conflict',
            code: 112,
          });
          transient.addErrorLabel('TransientTransactionError');
          throw transient;
        }
      },
      { connection },
    );

    expect(attempts).toBe(2);
    // The first attempt's write was rolled back; only the retry committed.
    expect(await Probe.find().distinct('key')).toEqual(['attempt-2']);
  });

  it('propagates operations automatically to the session (async local storage)', async () => {
    await runInTransaction(
      async () => {
        await Probe.create([{ key: 'implicit-session' }]);
        throw new Error('rollback');
      },
      { connection },
    ).catch(() => undefined);

    expect(await Probe.countDocuments()).toBe(0);
  });
});
