import type { Logger } from 'pino';

import type { MediaService } from '../../infrastructure/media/cloudinary.js';
import { CategoryModel } from '../catalog/category.model.js';
import { EventModel } from '../events/event.model.js';
import { OrganizationModel } from '../organizations/organization.model.js';
import { UserModel } from '../users/user.model.js';

import { MediaDeletionModel } from './media-deletion.model.js';

const MAX_ATTEMPTS = 8;
const LOCK_MS = 60_000;

/** Is this Cloudinary public ID still referenced anywhere? Checked right before deleting. */
export async function isImageReferenced(publicId: string): Promise<boolean> {
  const checks = await Promise.all([
    EventModel.exists({
      $or: [{ 'coverImage.publicId': publicId }, { 'gallery.publicId': publicId }],
    }),
    CategoryModel.exists({ 'image.publicId': publicId }),
    OrganizationModel.exists({
      $or: [{ 'logo.publicId': publicId }, { 'coverImage.publicId': publicId }],
    }),
    UserModel.exists({ 'avatar.publicId': publicId }),
  ]);
  return checks.some(Boolean);
}

export interface CleanupResult {
  processed: number;
  deleted: number;
  skipped: number;
  failed: number;
}

/**
 * Deletes replaced/removed images from Cloudinary, retry-safely:
 * - scheduling is an idempotent upsert (duplicates collapse into one row);
 * - each row is claimed with a lease, so concurrent workers never process it twice;
 * - references are re-checked at deletion time, so an image shared by a
 *   duplicated event (or re-attached meanwhile) is never deleted;
 * - Cloudinary "not found" counts as success; failures back off exponentially.
 */
export class MediaCleanupService {
  constructor(
    private readonly media: MediaService,
    private readonly logger: Logger,
  ) {}

  async schedule(publicIds: readonly (string | null | undefined)[], reason: string): Promise<void> {
    const ids = [...new Set(publicIds.filter((id): id is string => Boolean(id)))];
    if (ids.length === 0) return;
    await MediaDeletionModel.bulkWrite(
      ids.map((publicId) => ({
        updateOne: {
          filter: { publicId },
          update: {
            $set: {
              status: 'pending',
              reason,
              nextAttemptAt: new Date(),
              lockedUntil: null,
              completedAt: null,
            },
            $setOnInsert: { publicId, attempts: 0 },
          },
          upsert: true,
        },
      })),
    );
  }

  /** Processes up to `limit` due rows. Safe to run concurrently and repeatedly. */
  async processDue(limit = 25, now = new Date()): Promise<CleanupResult> {
    const result: CleanupResult = { processed: 0, deleted: 0, skipped: 0, failed: 0 };
    if (!this.media.enabled) return result;

    for (let i = 0; i < limit; i += 1) {
      const row = await MediaDeletionModel.findOneAndUpdate(
        {
          $or: [
            { status: 'pending', nextAttemptAt: { $lte: now } },
            // A worker died mid-way: its lease expired.
            { status: 'processing', lockedUntil: { $lte: now } },
          ],
        },
        {
          $set: { status: 'processing', lockedUntil: new Date(now.getTime() + LOCK_MS) },
          $inc: { attempts: 1 },
        },
        { returnDocument: 'after', sort: { nextAttemptAt: 1 } },
      ).lean();
      if (!row) break;
      result.processed += 1;

      try {
        if (await isImageReferenced(row.publicId)) {
          await MediaDeletionModel.updateOne(
            { _id: row._id, status: 'processing' },
            { $set: { status: 'skipped', completedAt: new Date(), lockedUntil: null } },
          );
          result.skipped += 1;
          continue;
        }
        await this.media.destroyImage(row.publicId);
        await MediaDeletionModel.updateOne(
          { _id: row._id, status: 'processing' },
          { $set: { status: 'done', completedAt: new Date(), lockedUntil: null, lastError: null } },
        );
        result.deleted += 1;
      } catch (err) {
        const exhausted = row.attempts >= MAX_ATTEMPTS;
        const backoffMs = Math.min(2 ** row.attempts * 30_000, 6 * 3_600_000);
        await MediaDeletionModel.updateOne(
          { _id: row._id, status: 'processing' },
          {
            $set: {
              status: exhausted ? 'failed' : 'pending',
              nextAttemptAt: new Date(Date.now() + backoffMs),
              lockedUntil: null,
              lastError: err instanceof Error ? err.message.slice(0, 500) : 'unknown error',
            },
          },
        );
        result.failed += 1;
        this.logger.warn(
          { err, publicId: row.publicId, attempt: row.attempts },
          'Image cleanup failed',
        );
      }
    }
    return result;
  }
}
