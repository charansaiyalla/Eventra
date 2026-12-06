import { REVIEW_REPORT_REASONS, REVIEW_STATUSES } from '@eventra/shared';
import { model, Schema, type InferSchemaType, type Types } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

/**
 * An attendee's review of an event: one per (user, event), only after the user
 * checked in with a ticket. Moderation: pending → published | rejected;
 * published ⇄ hidden.
 */
const reviewSchema = new Schema(
  {
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    rating: { type: Number, required: true, min: 1, max: 5, validate: Number.isInteger },
    title: { type: String, default: null, maxlength: 100 },
    body: { type: String, required: true, maxlength: 2000 },
    status: { type: String, enum: REVIEW_STATUSES, required: true },
    reportCount: { type: Number, default: 0, min: 0 },
    moderatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    moderatedAt: { type: Date, default: null },
    moderationNote: { type: String, default: null, maxlength: 300 },
  },
  { ...baseSchemaOptions, collection: 'reviews' },
);
reviewSchema.index({ eventId: 1, userId: 1 }, { unique: true, name: 'event_user_unique' });
reviewSchema.index({ eventId: 1, status: 1, createdAt: -1 }, { name: 'event_status_recent' });
reviewSchema.index({ status: 1, reportCount: -1, createdAt: -1 }, { name: 'moderation_queue' });

export type LeanReview = InferSchemaType<typeof reviewSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};
export const ReviewModel = model('Review', reviewSchema);

/** One report per (review, reporter). */
const reviewReportSchema = new Schema(
  {
    reviewId: { type: Schema.Types.ObjectId, ref: 'Review', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, enum: REVIEW_REPORT_REASONS, required: true },
  },
  { ...baseSchemaOptions, collection: 'review_reports' },
);
reviewReportSchema.index({ reviewId: 1, userId: 1 }, { unique: true, name: 'review_user_unique' });

export const ReviewReportModel = model('ReviewReport', reviewReportSchema);
