import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach } from 'vitest';

import { applyIndexes } from '../../../src/infrastructure/database/indexes/index-manager.js';
import { indexedModels } from '../../../src/infrastructure/database/indexes/index-registry.js';
import { MongoDatabase } from '../../../src/infrastructure/database/mongo.connection.js';
import { logger } from '../../../src/infrastructure/logging/logger.js';
import { syncSystemRoles } from '../../../src/modules/organizations/role.model.js';
import { testInfrastructureConfig } from '../../infrastructure/helpers/infra-env.js';

/**
 * Connects Mongoose's default connection (the one the models use) to an
 * isolated test database, creates all registered indexes (as production would
 * via `pnpm db:indexes apply`), clears collections between tests and drops the
 * database afterwards.
 */
export function useTestDatabase(name: string): void {
  const database = new MongoDatabase({
    config: testInfrastructureConfig({ mongo: { dbName: `eventra_test_${name}` } }).mongo,
    logger,
    connection: mongoose.connection,
  });

  beforeAll(async () => {
    await database.connect();
    await mongoose.connection.db!.dropDatabase();
    await applyIndexes(indexedModels, { logger });
  });

  beforeEach(async () => {
    const collections = await mongoose.connection.db!.collections();
    await Promise.all(collections.map((collection) => collection.deleteMany({})));
    await syncSystemRoles();
  });

  afterAll(async () => {
    await mongoose.connection.db?.dropDatabase();
    await database.disconnect();
  });
}
