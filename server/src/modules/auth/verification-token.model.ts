import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

export const TOKEN_PURPOSES = ['email_verification', 'password_reset', 'email_change'] as const;
export type TokenPurpose = (typeof TOKEN_PURPOSES)[number];

/**
 * Single-use, expiring tokens sent by email. Only an HMAC hash is stored; the
 * plaintext exists only in the email link.
 */
const verificationTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    purpose: { type: String, enum: TOKEN_PURPOSES, required: true },
    tokenHash: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true },
    consumedAt: { type: Date, default: null },
    /** Purpose-specific data, e.g. the new address for an email change. */
    email: { type: String, default: null, lowercase: true, trim: true },
  },
  baseSchemaOptions,
);

verificationTokenSchema.index({ tokenHash: 1 }, { unique: true, name: 'token_hash_unique' });
verificationTokenSchema.index({ userId: 1, purpose: 1, consumedAt: 1 }, { name: 'user_purpose' });
// Cleanup a day after expiry; expiry and single use are enforced in code.
verificationTokenSchema.index(
  { expiresAt: 1 },
  { name: 'expires_at_ttl', expireAfterSeconds: 24 * 3600 },
);

export type VerificationToken = InferSchemaType<typeof verificationTokenSchema>;
export type VerificationTokenDocument = HydratedDocument<VerificationToken>;

export const VerificationTokenModel = model(
  'VerificationToken',
  verificationTokenSchema,
  'verificationtokens',
);
