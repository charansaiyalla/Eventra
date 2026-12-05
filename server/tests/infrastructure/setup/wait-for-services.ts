import { Redis } from 'ioredis';
import mongoose from 'mongoose';

import { TEST_MONGODB_URI, TEST_REDIS_URL } from '../helpers/infra-env.js';

const DEADLINE_MS = 60_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs once before the infra project. Waits until MongoDB is a writable
 * PRIMARY of a replica set (transactions are impossible on a standalone
 * server, so that is rejected outright) and Redis answers PING.
 */
async function waitForMongoPrimary(): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS;
  let lastError = 'not reachable';

  while (Date.now() < deadline) {
    const client = new mongoose.mongo.MongoClient(TEST_MONGODB_URI, {
      serverSelectionTimeoutMS: 2_000,
    });
    try {
      await client.connect();
      const hello = await client.db('admin').command({ hello: 1 });
      if (!hello.setName) {
        throw new Error(
          'MongoDB is a standalone server; transaction tests need a replica set (docker compose up -d mongo)',
        );
      }
      if (hello.isWritablePrimary === true) return;
      lastError = 'replica set has no writable primary yet';
    } catch (err) {
      if (err instanceof Error && err.message.includes('standalone')) throw err;
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      await client.close();
    }
    await sleep(1_000);
  }
  throw new Error(`MongoDB replica set not ready within ${DEADLINE_MS}ms: ${lastError}`);
}

async function waitForRedis(): Promise<void> {
  const deadline = Date.now() + DEADLINE_MS;
  let lastError = 'not reachable';

  while (Date.now() < deadline) {
    const client = new Redis(TEST_REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null,
    });
    try {
      await client.connect();
      await client.ping();
      return;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      client.disconnect();
    }
    await sleep(1_000);
  }
  throw new Error(`Redis not ready within ${DEADLINE_MS}ms: ${lastError}`);
}

export default async function setup(): Promise<void> {
  try {
    await Promise.all([waitForMongoPrimary(), waitForRedis()]);
  } catch (err) {
    throw new Error(
      `${err instanceof Error ? err.message : String(err)}\n` +
        'Start local infrastructure with `docker compose up -d --wait` (see README).',
      { cause: err },
    );
  }
}
