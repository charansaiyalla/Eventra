import { model, Schema, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

export const USER_STATUSES = ['active', 'suspended', 'deactivated'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/** Platform-level role. Organization roles live on memberships, not here. */
export const PLATFORM_ROLES = ['user', 'super_admin'] as const;

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 80 },
    /** Always stored normalized (trimmed, lowercase). */
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
    emailVerifiedAt: { type: Date, default: null },
    /** Argon2id hash. Null for Google-only accounts. Never selected by default. */
    passwordHash: { type: String, default: null, select: false },
    /** Google account subject ("sub"), set once Google Login is linked. */
    googleId: { type: String, default: undefined, select: false },
    status: { type: String, enum: USER_STATUSES, default: 'active', required: true },
    platformRole: { type: String, enum: PLATFORM_ROLES, default: 'user', required: true },
    /** Set by a super admin when suspending the account (cleared on reactivation). */
    suspendedAt: { type: Date, default: null },
    suspensionReason: { type: String, default: null, maxlength: 500 },
    // --- Profile (Module 06) ---------------------------------------------------
    /** E.164 phone number, e.g. +919876543210. */
    phone: { type: String, default: null, trim: true, match: /^\+[1-9]\d{6,14}$/ },
    city: { type: String, default: null, trim: true, maxlength: 80 },
    /** ISO 3166-1 alpha-2, upper-case. */
    countryCode: { type: String, default: null, uppercase: true, match: /^[A-Z]{2}$/ },
    bio: { type: String, default: null, trim: true, maxlength: 280 },
    /** Reference to an image we host (Cloudinary public ID), never an arbitrary URL. */
    avatar: {
      type: new Schema(
        {
          provider: { type: String, enum: ['cloudinary'], required: true },
          publicId: { type: String, required: true, maxlength: 255 },
          version: { type: Number, default: null },
        },
        { _id: false },
      ),
      default: null,
    },
    // --- Account lifecycle ---------------------------------------------------------
    /** Set when the user asked to delete the account; personal data is anonymized later. */
    deletionRequestedAt: { type: Date, default: null },
    deletionScheduledFor: { type: Date, default: null },
    anonymizedAt: { type: Date, default: null },
    termsAcceptedAt: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    security: {
      type: new Schema(
        {
          failedLoginCount: { type: Number, default: 0, min: 0 },
          lockedUntil: { type: Date, default: null },
          passwordChangedAt: { type: Date, default: null },
        },
        { _id: false },
      ),
      default: () => ({}),
      select: false,
    },
  },
  {
    ...baseSchemaOptions,
    toJSON: {
      ...baseSchemaOptions.toJSON,
      transform: (_doc: unknown, ret: Record<string, unknown>) => {
        delete ret._id;
        delete ret.passwordHash;
        delete ret.googleId;
        delete ret.security;
        return ret;
      },
    },
  },
);

userSchema.index({ email: 1 }, { unique: true, name: 'email_unique' });
userSchema.index(
  { deletionScheduledFor: 1 },
  { name: 'deletion_due', partialFilterExpression: { deletionScheduledFor: { $type: 'date' } } },
);
userSchema.index(
  { googleId: 1 },
  {
    unique: true,
    name: 'google_id_unique',
    partialFilterExpression: { googleId: { $type: 'string' } },
  },
);

export type User = InferSchemaType<typeof userSchema>;
export const UserModel = model('User', userSchema, 'users');
export type UserDocument = ReturnType<(typeof UserModel)['hydrate']>;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
