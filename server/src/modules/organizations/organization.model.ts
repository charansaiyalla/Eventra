import { model, Schema, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

export const ORGANIZATION_STATUSES = ['active', 'suspended'] as const;
export const VERIFICATION_STATUSES = ['unverified', 'pending', 'verified', 'rejected'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

/**
 * Allowed verification transitions. Submitting moves to `pending`; only a
 * platform administrator's review moves `pending` to `verified`/`rejected`.
 * Creating an organization never verifies it.
 */
export const VERIFICATION_TRANSITIONS: Record<VerificationStatus, readonly VerificationStatus[]> = {
  unverified: ['pending'],
  pending: ['verified', 'rejected'],
  rejected: ['pending'],
  verified: [],
};

const imageSchema = new Schema(
  {
    provider: { type: String, enum: ['cloudinary'], required: true },
    publicId: { type: String, required: true, maxlength: 255 },
    version: { type: Number, default: null },
  },
  { _id: false },
);

const optionalString = (maxlength: number) => ({
  type: String,
  default: null,
  trim: true,
  maxlength,
});

const organizationSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    /** URL identifier, unique across the platform. */
    slug: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      maxlength: 60,
    },
    description: optionalString(2000),
    logo: { type: imageSchema, default: null },
    coverImage: { type: imageSchema, default: null },
    contactEmail: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    contactPhone: { type: String, default: null, trim: true, match: /^\+[1-9]\d{6,14}$/ },
    website: optionalString(300),
    address: {
      type: new Schema(
        {
          line1: optionalString(120),
          line2: optionalString(120),
          city: optionalString(80),
          state: optionalString(80),
          postalCode: optionalString(20),
          countryCode: { type: String, default: null, uppercase: true, match: /^[A-Z]{2}$/ },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    socialLinks: {
      type: new Schema(
        {
          instagram: optionalString(300),
          x: optionalString(300),
          facebook: optionalString(300),
          linkedin: optionalString(300),
          youtube: optionalString(300),
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    /** Platform-controlled: a suspended organization can't change anything. */
    status: { type: String, enum: ORGANIZATION_STATUSES, default: 'active', required: true },
    verification: {
      type: new Schema(
        {
          status: {
            type: String,
            enum: VERIFICATION_STATUSES,
            default: 'unverified',
            required: true,
          },
          legalName: optionalString(200),
          registrationNumber: optionalString(100),
          note: optionalString(1000),
          submittedAt: { type: Date, default: null },
          submittedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
          reviewedAt: { type: Date, default: null },
          reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
          rejectionReason: optionalString(1000),
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    settings: {
      type: new Schema(
        {
          visibility: { type: String, enum: ['public', 'private'], default: 'public' },
          timezone: { type: String, default: 'Asia/Kolkata', maxlength: 64 },
          currency: { type: String, default: 'INR', match: /^[A-Z]{3}$/ },
          notifications: {
            type: new Schema(
              {
                teamChanges: { type: Boolean, default: true },
                bookingAlerts: { type: Boolean, default: true },
                weeklySummary: { type: Boolean, default: false },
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
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  baseSchemaOptions,
);

organizationSchema.index({ slug: 1 }, { unique: true, name: 'slug_unique' });
organizationSchema.index(
  { 'verification.status': 1, 'verification.submittedAt': 1 },
  { name: 'verification_queue' },
);
organizationSchema.index({ createdBy: 1 }, { name: 'created_by' });

export type Organization = InferSchemaType<typeof organizationSchema>;
export const OrganizationModel = model('Organization', organizationSchema, 'organizations');
