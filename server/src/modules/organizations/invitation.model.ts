import { model, Schema, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked', 'expired'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/**
 * An invitation to join an organization with a role. The token exists only in
 * the emailed link; the database holds its HMAC hash. Invitations are kept
 * after acceptance/revocation as an audit trail (no TTL deletion).
 */
const invitationSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    /** Normalized address the invitation is bound to. */
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    roleId: { type: Schema.Types.ObjectId, ref: 'Role', required: true },
    tokenHash: { type: String, required: true, select: false },
    status: { type: String, enum: INVITATION_STATUSES, required: true, default: 'pending' },
    expiresAt: { type: Date, required: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    lastSentAt: { type: Date, required: true },
    sendCount: { type: Number, required: true, default: 1, min: 1 },
    acceptedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    acceptedAt: { type: Date, default: null },
    revokedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    revokedAt: { type: Date, default: null },
  },
  baseSchemaOptions,
);

invitationSchema.index({ tokenHash: 1 }, { unique: true, name: 'token_hash_unique' });
// At most one pending invitation per address per organization.
invitationSchema.index(
  { organizationId: 1, email: 1 },
  { unique: true, name: 'one_pending_per_email', partialFilterExpression: { status: 'pending' } },
);
invitationSchema.index(
  { organizationId: 1, status: 1, createdAt: -1 },
  { name: 'org_invitations' },
);
invitationSchema.index({ roleId: 1, status: 1 }, { name: 'role_invitations' });

export type Invitation = InferSchemaType<typeof invitationSchema>;
export const InvitationModel = model('Invitation', invitationSchema, 'invitations');
