import { model, Schema, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

/**
 * `invited` is reserved for memberships created ahead of acceptance; pending
 * invitations currently live in the invitations collection and a membership is
 * created (as `active`) when one is accepted.
 */
export const MEMBERSHIP_STATUSES = ['invited', 'active', 'suspended', 'removed'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

/** Allowed membership transitions (ownership changes only via transfer). */
export const MEMBERSHIP_TRANSITIONS: Record<MembershipStatus, readonly MembershipStatus[]> = {
  invited: ['active', 'removed'],
  active: ['suspended', 'removed'],
  suspended: ['active', 'removed'],
  removed: ['active'], // only by accepting a new invitation
};

const membershipSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    roleId: { type: Schema.Types.ObjectId, ref: 'Role', required: true },
    status: { type: String, enum: MEMBERSHIP_STATUSES, required: true, default: 'active' },
    /** Exactly one active owner per organization (see the partial unique index). */
    isOwner: { type: Boolean, required: true, default: false },
    joinedAt: { type: Date, default: null },
    invitationId: { type: Schema.Types.ObjectId, ref: 'Invitation', default: null },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    suspendedAt: { type: Date, default: null },
    removedAt: { type: Date, default: null },
  },
  baseSchemaOptions,
);

// One membership document per user per organization; removal and re-joining
// reuse it, so a user can never hold two memberships in the same tenant.
membershipSchema.index({ organizationId: 1, userId: 1 }, { unique: true, name: 'org_user_unique' });
membershipSchema.index(
  { organizationId: 1 },
  { unique: true, name: 'one_owner_per_org', partialFilterExpression: { isOwner: true } },
);
membershipSchema.index({ userId: 1, status: 1 }, { name: 'user_memberships' });
membershipSchema.index(
  { organizationId: 1, status: 1, roleId: 1 },
  { name: 'org_members_by_role' },
);

export type Membership = InferSchemaType<typeof membershipSchema>;
export const MembershipModel = model('Membership', membershipSchema, 'memberships');
