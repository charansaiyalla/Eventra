import type { Logger } from 'pino';

import { applyIndexes, inspectIndexes, type IndexedModel } from './index-manager.js';

/**
 * Runs before the API accepts traffic. Unique indexes (emails, slugs,
 * memberships) are correctness guarantees, so the API never serves requests
 * without them:
 * - development: missing indexes are created (and logged);
 * - production: startup fails until `pnpm db:indexes apply` has been run as a
 *   deliberate release step.
 * Extra (undeclared) indexes are only reported, never dropped here.
 */
export async function ensureIndexesAtStartup(
  models: readonly IndexedModel[],
  options: { autoApply: boolean; logger: Logger },
): Promise<void> {
  const report = await inspectIndexes(models);
  const missing = report.models.filter((m) => m.missing.length > 0);
  for (const model of report.models.filter((m) => m.extra.length > 0)) {
    options.logger.warn({ model: model.model, extra: model.extra }, 'Undeclared indexes present');
  }
  if (missing.length === 0) return;

  const names = missing.map((m) => m.model);
  if (!options.autoApply) {
    throw new Error(
      `Missing MongoDB indexes for ${names.join(', ')}. Run "pnpm db:indexes apply" before starting the API.`,
    );
  }
  options.logger.warn({ models: names }, 'Creating missing indexes (development only)');
  await applyIndexes(models, { logger: options.logger });
}
