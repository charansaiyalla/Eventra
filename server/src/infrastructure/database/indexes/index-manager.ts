import type { Model } from 'mongoose';
import type { Logger } from 'pino';

/**
 * Index management. Automatic index builds are disabled (see
 * mongoose.config.ts); instead, indexes declared on schemas with
 * `schema.index(...)` are applied deliberately by `pnpm db:indexes`.
 *
 * Each business module registers its models in `index-registry.ts`.
 */

/**
 * The members of a Mongoose model that index management uses. Structural, so
 * models of any document type can be registered without `Model<any>`.
 */
export type IndexedModel = Pick<
  Model<unknown>,
  | 'modelName'
  | 'collection'
  | 'schema'
  | 'db'
  | 'diffIndexes'
  | 'createCollection'
  | 'cleanIndexes'
  | 'createIndexes'
>;

export interface ModelIndexStatus {
  model: string;
  collection: string;
  /** Declared on the schema but missing in the database. */
  missing: string[];
  /** Present in the database but not declared on the schema (never dropped automatically). */
  extra: string[];
}

export interface IndexReport {
  inSync: boolean;
  models: ModelIndexStatus[];
}

const describeIndex = (index: unknown): string => JSON.stringify(index);

/** Compares schema-declared indexes with the database. Read-only. */
export async function inspectIndexes(models: readonly IndexedModel[]): Promise<IndexReport> {
  const statuses: ModelIndexStatus[] = [];

  for (const model of models) {
    const exists =
      (await model.db.db?.listCollections({ name: model.collection.collectionName }).hasNext()) ??
      false;

    if (!exists) {
      statuses.push({
        model: model.modelName,
        collection: model.collection.collectionName,
        missing: model.schema
          .indexes()
          .map(([fields, options]) => describeIndex({ key: fields, ...options })),
        extra: [],
      });
      continue;
    }

    const diff = await model.diffIndexes();
    statuses.push({
      model: model.modelName,
      collection: model.collection.collectionName,
      missing: diff.toCreate.map(describeIndex),
      extra: diff.toDrop.map(describeIndex),
    });
  }

  return {
    inSync: statuses.every((s) => s.missing.length === 0 && s.extra.length === 0),
    models: statuses,
  };
}

export interface ApplyIndexesOptions {
  /** Also drop database indexes not declared on the schema. Off by default. */
  dropExtra?: boolean;
  logger: Logger;
}

/**
 * Creates missing collections and indexes. Idempotent: running it again is a
 * no-op. Extra indexes are only dropped when explicitly requested, because a
 * dropped index on a large collection is expensive to rebuild.
 */
export async function applyIndexes(
  models: readonly IndexedModel[],
  { dropExtra = false, logger }: ApplyIndexesOptions,
): Promise<IndexReport> {
  for (const model of models) {
    const log = logger.child({
      model: model.modelName,
      collection: model.collection.collectionName,
    });

    await model.createCollection();
    if (dropExtra) {
      const dropped = await model.cleanIndexes();
      if (dropped.length > 0) log.warn({ dropped }, 'Dropped undeclared indexes');
    }
    await model.createIndexes();
    log.info('Indexes applied');
  }

  return inspectIndexes(models);
}
