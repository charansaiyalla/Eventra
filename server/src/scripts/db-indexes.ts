/**
 * Index management command.
 *
 *   pnpm --filter @eventra/server db:indexes            # inspect (read-only); exits 1 on drift
 *   pnpm --filter @eventra/server db:indexes apply      # create missing collections/indexes
 *   pnpm --filter @eventra/server db:indexes apply --drop-extra
 *                                                       # also drop undeclared indexes
 */
import { loadInfrastructureConfig } from '../config/infrastructure.config.js';
import { MongoDatabase } from '../infrastructure/database/mongo.connection.js';
import {
  applyIndexes,
  inspectIndexes,
  type IndexReport,
} from '../infrastructure/database/indexes/index-manager.js';
import { indexedModels } from '../infrastructure/database/indexes/index-registry.js';
import { logger } from '../infrastructure/logging/logger.js';

function printReport(report: IndexReport): void {
  if (report.models.length === 0) {
    logger.info('No models are registered for index management yet');
    return;
  }
  for (const status of report.models) {
    logger.info(
      status,
      `${status.model}: ${status.missing.length} missing, ${status.extra.length} extra`,
    );
  }
  logger.info(report.inSync ? 'All indexes are in sync' : 'Index drift detected');
}

async function main(): Promise<void> {
  const [command = 'status', ...flags] = process.argv.slice(2);
  if (command !== 'status' && command !== 'apply') {
    throw new Error(`Unknown command "${command}". Use "status" or "apply".`);
  }

  const database = new MongoDatabase({ config: loadInfrastructureConfig().mongo, logger });
  await database.connect();

  try {
    const report =
      command === 'apply'
        ? await applyIndexes(indexedModels, { dropExtra: flags.includes('--drop-extra'), logger })
        : await inspectIndexes(indexedModels);
    printReport(report);
    if (!report.inSync) process.exitCode = 1;
  } finally {
    await database.disconnect();
  }
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'Index management failed');
  process.exitCode = 1;
});
