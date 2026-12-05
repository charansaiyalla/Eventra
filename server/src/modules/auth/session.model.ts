import { model, Schema, type HydratedDocument, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

export const SESSION_REVOKE_REASONS = [
  'logout',
  'logout_all',
  'user_revoked',
  'password_reset',
  'password_changed',
  'refresh_token_reuse',
  'account_deactivated',
  'credentials_reset',
] as const;
export type SessionRevokeReason = (typeof SESSION_REVOKE_REASONS)[number];

/**
 * One login session (= one refresh-token family). Only HMAC hashes of refresh
 * tokens are stored. A token rotated out of the session moves to
 * `previousTokenHashes`; presenting one of those again is token reuse.
 */
const sessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    refreshTokenHash: { type: String, required: true, select: false },
    previousTokenHashes: { type: [String], default: [], select: false },
    authMethod: { type: String, enum: ['password', 'google'], required: true },
    /** Absolute end of the session; rotation never extends it. */
    expiresAt: { type: Date, required: true },
    lastRotatedAt: { type: Date, required: true },
    lastUsedAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, enum: SESSION_REVOKE_REASONS, default: null },
    /** Display-safe metadata only: truncated IP and a parsed user-agent summary. */
    ipAddress: { type: String, default: null },
    device: {
      type: new Schema(
        {
          browser: { type: String, default: 'Unknown browser' },
          os: { type: String, default: 'Unknown OS' },
          type: {
            type: String,
            enum: ['desktop', 'mobile', 'tablet', 'unknown'],
            default: 'unknown',
          },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
  },
  baseSchemaOptions,
);

sessionSchema.index({ refreshTokenHash: 1 }, { unique: true, name: 'refresh_token_hash_unique' });
sessionSchema.index({ previousTokenHashes: 1 }, { name: 'previous_token_hashes' });
sessionSchema.index({ userId: 1, revokedAt: 1, expiresAt: -1 }, { name: 'user_active_sessions' });
// Cleanup only: expired sessions are removed a week after expiry. Expiry and
// revocation are enforced by the application, never by waiting for this index.
sessionSchema.index(
  { expiresAt: 1 },
  { name: 'expires_at_ttl', expireAfterSeconds: 7 * 24 * 3600 },
);

export type Session = InferSchemaType<typeof sessionSchema>;
export type SessionDocument = HydratedDocument<Session>;

export const SessionModel = model('Session', sessionSchema, 'sessions');
