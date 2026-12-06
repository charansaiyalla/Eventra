/**
 * Versioned data migrations. Run explicitly during a release, never on API start.
 *
 *   pnpm --filter @eventra/server db:migrate            # list applied / pending (read-only)
 *   pnpm --filter @eventra/server db:migrate apply      # apply pending, in order
 *
 * Production (from the built image): `node dist/scripts/db-migrate.js apply`
 *
 * Rules: migrations are forward-only, idempotent and non-destructive; each one
 * is recorded in `schema_migrations` with timings. A lock document prevents two
 * runners from applying at once. Recovery = restore from backup (docs/deployment.md).
 */
import mongoose from 'mongoose';

import { appConfig } from '../config/app.config.js';
import { loadInfrastructureConfig } from '../config/infrastructure.config.js';
import { MongoDatabase } from '../infrastructure/database/mongo.connection.js';
import { logger } from '../infrastructure/logging/logger.js';
import { createServices } from '../services.js';

interface Migration {
  id: string;
  description: string;
  up(): Promise<void>;
}

/** Append only. Never edit a migration that has run in production. */
function migrations(): Migration[] {
  return [
    {
      id: '2026-12-01-issue-tickets-for-existing-bookings',
      description:
        'Module 20: issue digital tickets for bookings confirmed before digital tickets existed (idempotent sweep).',
      async up() {
        const services = createServices(appConfig);
        for (let round = 0; round < 1_000; round += 1) {
          const { issued } = await services.issuedTickets.sweep(new Date(), 200);
          logger.info({ issued, round }, 'ticket backfill batch');
          if (issued === 0) break;
        }
      },
    },
  ];
}

const LOCK_ID = 'migration-lock';
const LOCK_TTL_MS = 30 * 60_000;

async function main(): Promise<void> {
  const [command = 'status'] = process.argv.slice(2);
  if (command !== 'status' && command !== 'apply') {
    throw new Error(`Unknown command "${command}". Use "status" or "apply".`);
  }
  const database = new MongoDatabase({ config: loadInfrastructureConfig().mongo, logger });
  await database.connect();
  const collection = mongoose.connection.db!.collection<{
    _id: string;
    appliedAt?: Date;
    durationMs?: number;
    description?: string;
    lockedUntil?: Date;
  }>('schema_migrations');
  try {
    const applied = new Set(
      (await collection.find({ _id: { $ne: LOCK_ID } }).toArray()).map((m) => m._id),
    );
    const pending = migrations().filter((m) => !applied.has(m.id));
    logger.info({ applied: [...applied], pending: pending.map((m) => m.id) }, 'Migrations');
    if (command === 'status' || pending.length === 0) return;

    const now = new Date();
    const lock = await collection
      .findOneAndUpdate(
        { _id: LOCK_ID, $or: [{ lockedUntil: { $lt: now } }, { lockedUntil: { $exists: false } }] },
        { $set: { lockedUntil: new Date(now.getTime() + LOCK_TTL_MS) } },
        { upsert: true, returnDocument: 'after' },
      )
      .catch(() => null);
    if (!lock) throw new Error('Another migration run holds the lock; try again later.');
    try {
      for (const migration of pending) {
        const started = Date.now();
        logger.info({ id: migration.id }, `Applying: ${migration.description}`);
        await migration.up();
        await collection.insertOne({
          _id: migration.id,
          description: migration.description,
          appliedAt: new Date(),
          durationMs: Date.now() - started,
        });
        logger.info({ id: migration.id, durationMs: Date.now() - started }, 'Applied');
      }
    } finally {
      await collection.updateOne({ _id: LOCK_ID }, { $set: { lockedUntil: new Date(0) } });
    }
  } finally {
    await database.disconnect();
  }
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'Migration failed; nothing after the failing migration was applied');
  process.exitCode = 1;
});
