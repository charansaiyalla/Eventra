import { model, Schema } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

export const MEDIA_DELETION_STATUSES = [
  'pending',
  'processing',
  'done',
  'skipped',
  'failed',
] as const;

/**
 * Durable queue of Cloudinary assets that MAY be orphaned (replaced or
 * removed). The cleanup task deletes an asset only after confirming nothing
 * references it any more; otherwise it is marked `skipped`. Survives crashes
 * and Redis outages because it lives in MongoDB.
 */
const mediaDeletionSchema = new Schema(
  {
    publicId: { type: String, required: true, maxlength: 255 },
    status: { type: String, enum: MEDIA_DELETION_STATUSES, default: 'pending', required: true },
    reason: { type: String, default: null, maxlength: 60 },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: () => new Date() },
    lockedUntil: { type: Date, default: null },
    lastError: { type: String, default: null, maxlength: 500 },
    completedAt: { type: Date, default: null },
  },
  { ...baseSchemaOptions, collection: 'media_deletions' },
);

// One open request per asset; re-scheduling a done/skipped asset reopens it.
mediaDeletionSchema.index({ publicId: 1 }, { unique: true, name: 'public_id_unique' });
mediaDeletionSchema.index({ status: 1, nextAttemptAt: 1 }, { name: 'due' });

export const MediaDeletionModel = model('MediaDeletion', mediaDeletionSchema);
