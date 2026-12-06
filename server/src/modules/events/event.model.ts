import { EVENT_REVIEW_STATUSES, EVENT_STATUSES, EVENT_VISIBILITIES } from '@eventra/shared';
import { model, Schema, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';
import { locationMongooseSchema } from '../locations/location.js';

/** A Cloudinary asset attached to an event (cover or gallery). */
export const eventImageSchema = new Schema(
  {
    provider: { type: String, enum: ['cloudinary'], required: true },
    publicId: { type: String, required: true, maxlength: 255 },
    version: { type: Number, default: null },
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    format: { type: String, default: null, maxlength: 10 },
    bytes: { type: Number, default: null },
    alt: { type: String, default: null, maxlength: 200 },
  },
  { _id: true, timestamps: false },
);

const pricingSchema = new Schema(
  {
    currency: { type: String, default: 'INR' },
    minPrice: { type: Number, default: null, min: 0 },
    maxPrice: { type: Number, default: null, min: 0 },
    available: { type: Boolean, default: false },
  },
  { _id: false },
);

/**
 * Events belong to exactly one organization. Draft fields are optional;
 * publishing validates completeness (events.service `readiness`). `revision`
 * is an optimistic-concurrency counter bumped by every update.
 */
const eventSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    slug: {
      type: String,
      required: true,
      lowercase: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      maxlength: 90,
    },
    summary: { type: String, default: null, maxlength: 280 },
    description: { type: String, default: null, maxlength: 10_000 },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', default: null },
    subcategoryId: { type: Schema.Types.ObjectId, ref: 'Category', default: null },
    /** [categoryId, subcategoryId?]: one multikey field for category filters. */
    categoryIds: { type: [Schema.Types.ObjectId], default: [] },
    tags: { type: [String], default: [] },
    startsAt: { type: Date, default: null },
    endsAt: { type: Date, default: null },
    timezone: { type: String, required: true, default: 'Asia/Kolkata' },
    salesStartAt: { type: Date, default: null },
    salesEndAt: { type: Date, default: null },
    location: { type: locationMongooseSchema, default: null },
    coverImage: { type: eventImageSchema, default: null },
    gallery: { type: [eventImageSchema], default: [] },
    policies: {
      type: new Schema(
        {
          ageLimit: { type: Number, default: null, min: 0, max: 99 },
          refundPolicyText: { type: String, default: null, maxlength: 2000 },
          additionalInfo: { type: String, default: null, maxlength: 2000 },
          /** Organizer-configured cancellation rules (enforced by the refunds module). */
          refundRules: {
            type: new Schema(
              {
                allowCancellation: { type: Boolean, default: false },
                requiresApproval: { type: Boolean, default: true },
                tiers: {
                  type: [
                    new Schema(
                      {
                        hoursBeforeStart: { type: Number, required: true, min: 0, max: 24 * 365 },
                        refundBps: { type: Number, required: true, min: 0, max: 10_000 },
                      },
                      { _id: false },
                    ),
                  ],
                  default: [],
                },
              },
              { _id: false },
            ),
            default: () => ({}),
          },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    visibility: { type: String, enum: EVENT_VISIBILITIES, default: 'public' },
    status: { type: String, enum: EVENT_STATUSES, default: 'draft', required: true },
    isFeatured: { type: Boolean, default: false },
    /** Platform moderation (super admins). A suspended event is hidden everywhere public and can't sell. */
    moderation: {
      type: new Schema(
        {
          reviewStatus: { type: String, enum: EVENT_REVIEW_STATUSES, default: 'not_required' },
          reviewNote: { type: String, default: null, maxlength: 500 },
          reviewedAt: { type: Date, default: null },
          reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
          submittedAt: { type: Date, default: null },
          suspendedAt: { type: Date, default: null },
          suspensionReason: { type: String, default: null, maxlength: 500 },
          reportCount: { type: Number, default: 0, min: 0 },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    pricing: { type: pricingSchema, default: () => ({}) },
    /** Engagement counters for "trending" (maintained with $inc by wishlist and bookings). */
    stats: {
      type: new Schema(
        {
          ticketsSold: { type: Number, default: 0, min: 0 },
          wishlistCount: { type: Number, default: 0, min: 0 },
          /** ticketsSold * 3 + wishlistCount */
          popularity: { type: Number, default: 0, min: 0 },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    publishedAt: { type: Date, default: null },
    /** First publication; drafts never published may be hard-deleted. */
    firstPublishedAt: { type: Date, default: null },
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    cancellation: {
      type: new Schema(
        {
          reason: { type: String, required: true, maxlength: 1000 },
          cancelledAt: { type: Date, required: true },
          cancelledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
        },
        { _id: false },
      ),
      default: null,
    },
    archivedAt: { type: Date, default: null },
    archivedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    revision: { type: Number, default: 0, min: 0 },
  },
  { ...baseSchemaOptions, collection: 'events' },
);

eventSchema.index({ slug: 1 }, { unique: true, name: 'slug_unique' });
// Organizer dashboards.
eventSchema.index({ organizationId: 1, status: 1, updatedAt: -1 }, { name: 'org_status_updated' });
eventSchema.index({ organizationId: 1, startsAt: 1 }, { name: 'org_starts' });
// Public discovery: equality prefix (status, visibility), then the filter, then the sort key.
eventSchema.index({ status: 1, visibility: 1, startsAt: 1 }, { name: 'public_upcoming' });
eventSchema.index(
  { status: 1, visibility: 1, 'location.cityKey': 1, startsAt: 1 },
  { name: 'public_city_upcoming' },
);
eventSchema.index(
  { status: 1, visibility: 1, categoryIds: 1, startsAt: 1 },
  { name: 'public_category_upcoming' },
);
eventSchema.index(
  { status: 1, visibility: 1, isFeatured: 1, startsAt: 1 },
  { name: 'public_featured_upcoming' },
);
eventSchema.index(
  { status: 1, visibility: 1, 'pricing.minPrice': 1, startsAt: 1 },
  { name: 'public_price' },
);
eventSchema.index({ status: 1, visibility: 1, publishedAt: -1 }, { name: 'public_recent' });
eventSchema.index(
  { status: 1, visibility: 1, 'stats.popularity': -1, startsAt: 1 },
  { name: 'public_trending' },
);
// Organizer public profile: published events of one organization.
eventSchema.index(
  { organizationId: 1, status: 1, visibility: 1, startsAt: 1 },
  { name: 'org_public_upcoming' },
);
// Category reference counting.
eventSchema.index({ categoryIds: 1 }, { name: 'category_refs' });
// Full-text search (one text index per collection).
eventSchema.index(
  { title: 'text', tags: 'text', summary: 'text', description: 'text' },
  {
    name: 'event_text',
    weights: { title: 10, tags: 5, summary: 3, description: 1 },
    default_language: 'english',
  },
);

export type Event = InferSchemaType<typeof eventSchema>;
export const EventModel = model('Event', eventSchema);
export type EventDocument = ReturnType<(typeof EventModel)['hydrate']>;
