import { NOTIFICATION_TYPES } from '@eventra/shared';
import { model, Schema, type InferSchemaType, type Types } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

/** In-app notification, owned by one user. Kept 180 days (TTL). */
const notificationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    title: { type: String, required: true, maxlength: 140 },
    body: { type: String, required: true, maxlength: 500 },
    link: { type: String, default: null, maxlength: 300 },
    readAt: { type: Date, default: null },
    /** The same logical notification is created at most once (outbox retries). */
    dedupeKey: { type: String, default: undefined, maxlength: 200 },
  },
  { ...baseSchemaOptions, collection: 'notifications' },
);
notificationSchema.index({ userId: 1, createdAt: -1 }, { name: 'user_recent' });
notificationSchema.index(
  { userId: 1, readAt: 1 },
  { name: 'user_unread', partialFilterExpression: { readAt: null } },
);
notificationSchema.index(
  { dedupeKey: 1 },
  {
    unique: true,
    name: 'dedupe_unique',
    partialFilterExpression: { dedupeKey: { $type: 'string' } },
  },
);
notificationSchema.index({ createdAt: 1 }, { name: 'ttl_180d', expireAfterSeconds: 180 * 86_400 });

export type LeanNotification = InferSchemaType<typeof notificationSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};
export const NotificationModel = model('Notification', notificationSchema);

/**
 * Per-user delivery preferences. Absent document = defaults (marketing email
 * OFF: marketing requires explicit, timestamped consent).
 */
const preferenceSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    emailMarketing: { type: Boolean, default: false },
    emailReviews: { type: Boolean, default: true },
    inAppReviews: { type: Boolean, default: true },
    marketingConsentAt: { type: Date, default: null },
  },
  { ...baseSchemaOptions, collection: 'notification_preferences' },
);
preferenceSchema.index({ userId: 1 }, { unique: true, name: 'user_unique' });

export const NotificationPreferenceModel = model('NotificationPreference', preferenceSchema);
