import mongoose from 'mongoose';

import { TEST_MONGODB_URI } from '../../infrastructure/helpers/infra-env.js';

/**
 * Waits for a writable PRIMARY of a replica set. Feature flows use
 * transactions, which a standalone server can't run, so one is refused.
 */
export default async function setup(): Promise<void> {
  const deadline = Date.now() + 60_000;
  let lastError = 'not reachable';
  while (Date.now() < deadline) {
    const client = new mongoose.mongo.MongoClient(TEST_MONGODB_URI, {
      serverSelectionTimeoutMS: 2_000,
    });
    try {
      await client.connect();
      const hello = await client.db('admin').command({ hello: 1 });
      if (!hello.setName) throw new Error('MongoDB is standalone; a replica set is required');
      if (hello.isWritablePrimary === true) return;
      lastError = 'no writable primary yet';
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (lastError.includes('standalone')) break;
    } finally {
      await client.close();
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(
    `MongoDB replica set not ready: ${lastError}\nStart it with \`pnpm infra:up\` or set TEST_MONGODB_URI.`,
  );
}
