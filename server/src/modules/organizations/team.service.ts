import type { InvitationPreview, InvitationSummary, TeamMember } from '@eventra/shared';
import mongoose, { type ClientSession } from 'mongoose';

import type { AppConfig } from '../../config/app.config.js';
import { runInTransaction } from '../../infrastructure/database/transaction.js';
import type { EmailService } from '../../infrastructure/email/email.service.js';
import { invitationTemplate } from '../../infrastructure/email/templates/team-emails.js';
import { buildImageUrl } from '../../infrastructure/media/cloudinary.js';
import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import { generateOpaqueToken, hashToken } from '../auth/security/tokens.js';
import { normalizeEmail, UserModel } from '../users/user.model.js';

import { assertAssignable, assertCanManage, isWithinAuthority } from './authority.js';
import { InvitationModel, type Invitation } from './invitation.model.js';
import {
  MEMBERSHIP_TRANSITIONS,
  MembershipModel,
  type MembershipStatus,
} from './membership.model.js';
import { OrganizationModel } from './organization.model.js';
import { getSystemRoleId, RoleModel } from './role.model.js';

export const INVITATION_TTL_DAYS = 7;
const RESEND_THROTTLE_MS = 60_000;

const notFound = (what: string) =>
  new AppError({
    statusCode: 404,
    code: `${what.toUpperCase()}_NOT_FOUND`,
    message: `${what[0]}${what.slice(1).toLowerCase()} not found`,
  });

const invalidInvitation = () =>
  new AppError({
    statusCode: 400,
    code: 'INVALID_INVITATION',
    message: 'This invitation is invalid or has already been used',
  });

/** "asha.verma@example.com" -> "as***@example.com" */
function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 2)}***@${domain}`;
}

const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);

type InvitationDoc = Invitation & { _id: mongoose.Types.ObjectId; createdAt: Date };

export class TeamService {
  constructor(
    private readonly config: AppConfig,
    private readonly email: EmailService,
    private readonly audit: AuditService,
  ) {}

  private hash(token: string): string {
    return hashToken(this.config.auth.tokenHashSecret, 'invitation', token);
  }

  /** Loads a role usable in this organization: a system role or one of its own custom roles. */
  private async loadOrgRole(organizationId: string, roleId: string, session?: ClientSession) {
    if (!mongoose.isValidObjectId(roleId)) throw notFound('ROLE');
    const role = await RoleModel.findOne({
      _id: roleId,
      $or: [{ isSystem: true }, { organizationId }],
    })
      .session(session ?? null)
      .lean();
    if (!role) throw notFound('ROLE');
    return role;
  }

  /** Membership in THIS organization only (another tenant's ID is simply not found). */
  private async loadMember(ctx: OrganizationContext, membershipId: string) {
    if (!mongoose.isValidObjectId(membershipId)) throw notFound('MEMBER');
    const membership = await MembershipModel.findOne({
      _id: membershipId,
      organizationId: ctx.organizationId,
    }).lean();
    if (!membership) throw notFound('MEMBER');
    const role = await RoleModel.findById(membership.roleId).select('permissions key name').lean();
    return { membership, role };
  }

  private assertTransition(from: MembershipStatus, to: MembershipStatus): void {
    if (!MEMBERSHIP_TRANSITIONS[from].includes(to)) {
      throw new AppError({
        statusCode: 409,
        code: 'INVALID_STATUS_TRANSITION',
        message: `A ${from} membership can't become ${to}`,
      });
    }
  }

  // --- Members --------------------------------------------------------------------

  async listMembers(
    ctx: OrganizationContext,
    actorId: string,
    options: { includeRemoved?: boolean } = {},
  ): Promise<TeamMember[]> {
    const memberships = await MembershipModel.find({
      organizationId: ctx.organizationId,
      status: options.includeRemoved
        ? { $in: ['active', 'suspended', 'removed'] }
        : { $in: ['active', 'suspended'] },
    }).lean();
    const [users, roles] = await Promise.all([
      UserModel.find({ _id: { $in: memberships.map((m) => m.userId) } })
        .select('name email avatar')
        .lean(),
      RoleModel.find({ _id: { $in: memberships.map((m) => m.roleId) } })
        .select('key name permissions')
        .lean(),
    ]);
    const userById = new Map(users.map((u) => [u._id.toString(), u]));
    const roleById = new Map(roles.map((r) => [r._id.toString(), r]));
    const cloudName = this.config.media.cloudinary?.cloudName;

    return memberships
      .flatMap((m) => {
        const user = userById.get(m.userId.toString());
        const role = roleById.get(m.roleId.toString());
        if (!user || !role) return [];
        const isSelf = m.userId.toString() === actorId;
        return [
          {
            membershipId: m._id.toString(),
            user: {
              id: user._id.toString(),
              name: user.name,
              email: user.email,
              avatarUrl: buildImageUrl(cloudName, user.avatar),
            },
            role: { id: role._id.toString(), key: role.key ?? null, name: role.name },
            status: m.status,
            isOwner: m.isOwner,
            isSelf,
            joinedAt: iso(m.joinedAt),
            suspendedAt: iso(m.suspendedAt),
            manageable:
              !m.isOwner &&
              !isSelf &&
              ctx.permissions.has('team.manage') &&
              isWithinAuthority(ctx, role.permissions),
          } satisfies TeamMember,
        ];
      })
      .sort(
        (a, b) => Number(b.isOwner) - Number(a.isOwner) || a.user.name.localeCompare(b.user.name),
      );
  }

  async getMember(
    ctx: OrganizationContext,
    actorId: string,
    membershipId: string,
  ): Promise<TeamMember> {
    const members = await this.listMembers(ctx, actorId, { includeRemoved: true });
    const member = members.find((m) => m.membershipId === membershipId);
    if (!member) throw notFound('MEMBER');
    return member;
  }

  async changeRole(
    ctx: OrganizationContext,
    actorId: string,
    membershipId: string,
    roleId: string,
    context: RequestContext,
  ) {
    const { membership, role: current } = await this.loadMember(ctx, membershipId);
    assertCanManage(ctx, {
      membershipId,
      isOwner: membership.isOwner,
      rolePermissions: current?.permissions ?? [],
    });
    if (membership.status === 'removed') {
      throw new AppError({
        statusCode: 409,
        code: 'MEMBER_REMOVED',
        message: 'This person is no longer a member',
      });
    }
    const next = await this.loadOrgRole(ctx.organizationId, roleId);
    assertAssignable(ctx, next);

    await MembershipModel.updateOne(
      { _id: membershipId, organizationId: ctx.organizationId },
      { $set: { roleId: next._id } },
    );
    await this.audit.record({
      action: 'team.member_role_changed',
      actorUserId: actorId,
      organizationId: ctx.organizationId,
      target: { type: 'membership', id: membershipId },
      metadata: { from: current?.name ?? null, to: next.name },
      context,
    });
    return this.getMember(ctx, actorId, membershipId);
  }

  async setStatus(
    ctx: OrganizationContext,
    actorId: string,
    membershipId: string,
    to: 'active' | 'suspended' | 'removed',
    context: RequestContext,
  ) {
    const { membership, role } = await this.loadMember(ctx, membershipId);
    assertCanManage(ctx, {
      membershipId,
      isOwner: membership.isOwner,
      rolePermissions: role?.permissions ?? [],
    });
    // Re-adding a removed member goes through a new invitation, never a status flip.
    if (membership.status === 'removed' && to === 'active') {
      throw new AppError({
        statusCode: 409,
        code: 'INVALID_STATUS_TRANSITION',
        message: 'Invite removed members again instead',
      });
    }
    this.assertTransition(membership.status, to);

    const now = new Date();
    const result = await MembershipModel.updateOne(
      { _id: membershipId, organizationId: ctx.organizationId, status: membership.status },
      {
        $set: {
          status: to,
          ...(to === 'suspended' && { suspendedAt: now }),
          ...(to === 'active' && { suspendedAt: null }),
          ...(to === 'removed' && { removedAt: now }),
        },
      },
    );
    if (result.modifiedCount !== 1) {
      throw new AppError({
        statusCode: 409,
        code: 'CONCURRENT_UPDATE',
        message: 'The membership changed meanwhile. Reload and try again.',
      });
    }
    await this.audit.record({
      action: {
        active: 'team.member_reactivated',
        suspended: 'team.member_suspended',
        removed: 'team.member_removed',
      }[to],
      actorUserId: actorId,
      organizationId: ctx.organizationId,
      target: { type: 'membership', id: membershipId },
      context,
    });
    return to === 'removed' ? null : this.getMember(ctx, actorId, membershipId);
  }

  /** Any non-owner member may leave; the owner must transfer ownership first. */
  async leave(ctx: OrganizationContext, actorId: string, context: RequestContext): Promise<void> {
    if (ctx.isOwner) {
      throw new AppError({
        statusCode: 409,
        code: 'OWNER_CANNOT_LEAVE',
        message: 'Transfer ownership before leaving',
      });
    }
    await MembershipModel.updateOne(
      { _id: ctx.membershipId, organizationId: ctx.organizationId },
      { $set: { status: 'removed', removedAt: new Date() } },
    );
    await this.audit.record({
      action: 'team.member_left',
      actorUserId: actorId,
      organizationId: ctx.organizationId,
      context,
    });
  }

  /**
   * Owner-only, separate from role updates. The previous owner becomes an
   * Admin. Both changes happen in one transaction; the one-owner unique index
   * guarantees there is never a second owner.
   */
  async transferOwnership(
    ctx: OrganizationContext,
    actorId: string,
    membershipId: string,
    context: RequestContext,
  ) {
    if (!ctx.isOwner) {
      throw new AppError({
        statusCode: 403,
        code: 'OWNER_ONLY',
        message: 'Only the owner can transfer ownership',
      });
    }
    const { membership } = await this.loadMember(ctx, membershipId);
    if (membership.status !== 'active' || membership.isOwner) {
      throw new AppError({
        statusCode: 409,
        code: 'INVALID_TRANSFER_TARGET',
        message: 'Choose an active member other than yourself',
      });
    }
    const [ownerRoleId, adminRoleId] = await Promise.all([
      getSystemRoleId('owner'),
      getSystemRoleId('admin'),
    ]);

    await runInTransaction(async (session) => {
      const demoted = await MembershipModel.updateOne(
        { _id: ctx.membershipId, organizationId: ctx.organizationId, isOwner: true },
        { $set: { isOwner: false, roleId: adminRoleId } },
        { session },
      );
      if (demoted.modifiedCount !== 1)
        throw new AppError({
          statusCode: 409,
          code: 'CONCURRENT_UPDATE',
          message: 'Ownership changed meanwhile',
        });
      await MembershipModel.updateOne(
        { _id: membershipId, organizationId: ctx.organizationId, status: 'active' },
        { $set: { isOwner: true, roleId: ownerRoleId } },
        { session },
      );
      await this.audit.record(
        {
          action: 'organization.ownership_transferred',
          actorUserId: actorId,
          organizationId: ctx.organizationId,
          target: { type: 'membership', id: membershipId },
          context,
        },
        session,
      );
    });
  }

  // --- Invitations ------------------------------------------------------------------

  private toSummary(
    invitation: InvitationDoc,
    roles: Map<string, string>,
    inviters: Map<string, string>,
  ): InvitationSummary {
    const expired = invitation.status === 'pending' && invitation.expiresAt <= new Date();
    return {
      id: invitation._id.toString(),
      email: invitation.email,
      role: {
        id: invitation.roleId.toString(),
        name: roles.get(invitation.roleId.toString()) ?? 'Unknown role',
      },
      status: expired ? 'expired' : invitation.status,
      invitedBy: inviters.has(invitation.invitedBy.toString())
        ? {
            id: invitation.invitedBy.toString(),
            name: inviters.get(invitation.invitedBy.toString())!,
          }
        : null,
      expiresAt: invitation.expiresAt.toISOString(),
      lastSentAt: invitation.lastSentAt.toISOString(),
      sendCount: invitation.sendCount,
      createdAt: invitation.createdAt.toISOString(),
    };
  }

  async listInvitations(ctx: OrganizationContext): Promise<InvitationSummary[]> {
    // Expiry is enforced lazily: stale pending invitations are marked expired here and on use.
    await InvitationModel.updateMany(
      { organizationId: ctx.organizationId, status: 'pending', expiresAt: { $lte: new Date() } },
      { $set: { status: 'expired' } },
    );
    const invitations = await InvitationModel.find({
      organizationId: ctx.organizationId,
      status: 'pending',
    })
      .sort({ createdAt: -1 })
      .lean();
    const [roles, inviters] = await Promise.all([
      RoleModel.find({ _id: { $in: invitations.map((i) => i.roleId) } })
        .select('name')
        .lean(),
      UserModel.find({ _id: { $in: invitations.map((i) => i.invitedBy) } })
        .select('name')
        .lean(),
    ]);
    const roleNames = new Map(roles.map((r) => [r._id.toString(), r.name]));
    const inviterNames = new Map(inviters.map((u) => [u._id.toString(), u.name]));
    return invitations.map((i) => this.toSummary(i, roleNames, inviterNames));
  }

  private async sendInvitationEmail(
    invitation: { _id: mongoose.Types.ObjectId; email: string; sendCount: number },
    token: string,
    names: { inviter: string; organization: string; role: string },
  ): Promise<void> {
    const url = new URL('/invitations/accept', this.config.clientUrl);
    url.hash = `token=${token}`;
    await this.email.send({
      to: invitation.email,
      category: 'organization_invitation',
      idempotencyKey: `invitation:${invitation._id.toString()}:${invitation.sendCount}`,
      email: invitationTemplate({
        inviterName: names.inviter,
        organizationName: names.organization,
        roleName: names.role,
        url: url.toString(),
        expiresInDays: INVITATION_TTL_DAYS,
      }),
    });
  }

  private inviteGuard: (organizationId: string) => Promise<void> = () => Promise.resolve();

  /** Plan limits (Module 24): team size. */
  setInviteGuard(guard: (organizationId: string) => Promise<void>): void {
    this.inviteGuard = guard;
  }

  async invite(
    ctx: OrganizationContext,
    actorId: string,
    input: { email: string; roleId: string },
    context: RequestContext,
  ): Promise<InvitationSummary> {
    await this.inviteGuard(ctx.organizationId);
    const email = normalizeEmail(input.email);
    const role = await this.loadOrgRole(ctx.organizationId, input.roleId);
    assertAssignable(ctx, role);

    const existingUser = await UserModel.findOne({ email }).select('_id').lean();
    if (existingUser) {
      const member = await MembershipModel.findOne({
        organizationId: ctx.organizationId,
        userId: existingUser._id,
      }).lean();
      if (member && member.status !== 'removed') {
        throw new AppError({
          statusCode: 409,
          code: 'ALREADY_MEMBER',
          message: 'This person is already a member',
        });
      }
    }
    // An expired pending invitation must not block a fresh one.
    await InvitationModel.updateMany(
      {
        organizationId: ctx.organizationId,
        email,
        status: 'pending',
        expiresAt: { $lte: new Date() },
      },
      { $set: { status: 'expired' } },
    );

    const token = generateOpaqueToken();
    const now = new Date();
    let invitation;
    try {
      invitation = await InvitationModel.create({
        organizationId: ctx.organizationId,
        email,
        roleId: role._id,
        tokenHash: this.hash(token),
        expiresAt: new Date(now.getTime() + INVITATION_TTL_DAYS * 24 * 3_600_000),
        invitedBy: actorId,
        lastSentAt: now,
      });
    } catch (err) {
      if (err instanceof mongoose.mongo.MongoServerError && err.code === 11000) {
        throw new AppError({
          statusCode: 409,
          code: 'INVITATION_EXISTS',
          message: 'There is already a pending invitation for this email. Resend it instead.',
        });
      }
      throw err;
    }

    await this.audit.record({
      action: 'team.invitation_created',
      actorUserId: actorId,
      organizationId: ctx.organizationId,
      target: { type: 'invitation', id: invitation._id.toString() },
      metadata: { role: role.name },
      context,
    });
    const [organization, inviter] = await Promise.all([
      OrganizationModel.findById(ctx.organizationId).select('name').lean(),
      UserModel.findById(actorId).select('name').lean(),
    ]);
    await this.sendInvitationEmail(invitation, token, {
      inviter: inviter?.name ?? 'A teammate',
      organization: organization?.name ?? 'an organization',
      role: role.name,
    });
    return this.toSummary(
      invitation.toObject(),
      new Map([[role._id.toString(), role.name]]),
      new Map([[actorId, inviter?.name ?? '']]),
    );
  }

  /** Issues a new token (the old link stops working) and extends the expiry. */
  async resend(
    ctx: OrganizationContext,
    actorId: string,
    invitationId: string,
    context: RequestContext,
  ): Promise<InvitationSummary> {
    if (!mongoose.isValidObjectId(invitationId)) throw notFound('INVITATION');
    const invitation = await InvitationModel.findOne({
      _id: invitationId,
      organizationId: ctx.organizationId,
    }).lean();
    if (!invitation || invitation.status !== 'pending') throw notFound('INVITATION');
    const role = await this.loadOrgRole(ctx.organizationId, invitation.roleId.toString());
    assertAssignable(ctx, role);
    if (Date.now() - invitation.lastSentAt.getTime() < RESEND_THROTTLE_MS) {
      throw new AppError({
        statusCode: 429,
        code: 'RESEND_TOO_SOON',
        message: 'Wait a minute before sending this invitation again',
      });
    }

    const token = generateOpaqueToken();
    const now = new Date();
    const updated = await InvitationModel.findOneAndUpdate(
      { _id: invitationId, organizationId: ctx.organizationId, status: 'pending' },
      {
        $set: {
          tokenHash: this.hash(token),
          lastSentAt: now,
          expiresAt: new Date(now.getTime() + INVITATION_TTL_DAYS * 24 * 3_600_000),
        },
        $inc: { sendCount: 1 },
      },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) throw notFound('INVITATION');

    await this.audit.record({
      action: 'team.invitation_resent',
      actorUserId: actorId,
      organizationId: ctx.organizationId,
      target: { type: 'invitation', id: invitationId },
      context,
    });
    const [organization, inviter] = await Promise.all([
      OrganizationModel.findById(ctx.organizationId).select('name').lean(),
      UserModel.findById(actorId).select('name').lean(),
    ]);
    await this.sendInvitationEmail(updated, token, {
      inviter: inviter?.name ?? 'A teammate',
      organization: organization?.name ?? 'an organization',
      role: role.name,
    });
    return this.toSummary(updated, new Map([[role._id.toString(), role.name]]), new Map());
  }

  async revoke(
    ctx: OrganizationContext,
    actorId: string,
    invitationId: string,
    context: RequestContext,
  ): Promise<void> {
    if (!mongoose.isValidObjectId(invitationId)) throw notFound('INVITATION');
    const result = await InvitationModel.updateOne(
      { _id: invitationId, organizationId: ctx.organizationId, status: 'pending' },
      { $set: { status: 'revoked', revokedAt: new Date(), revokedBy: actorId } },
    );
    if (result.modifiedCount !== 1) throw notFound('INVITATION');
    await this.audit.record({
      action: 'team.invitation_revoked',
      actorUserId: actorId,
      organizationId: ctx.organizationId,
      target: { type: 'invitation', id: invitationId },
      context,
    });
  }

  /** Public: enough for the invitee to recognise the invitation, nothing more. */
  async preview(token: string): Promise<InvitationPreview> {
    const invitation = await InvitationModel.findOne({ tokenHash: this.hash(token) }).lean();
    if (!invitation) throw invalidInvitation();
    const [organization, role, inviter] = await Promise.all([
      OrganizationModel.findById(invitation.organizationId).select('name logo').lean(),
      RoleModel.findById(invitation.roleId).select('name').lean(),
      UserModel.findById(invitation.invitedBy).select('name').lean(),
    ]);
    if (!organization) throw invalidInvitation();
    const expired = invitation.status === 'pending' && invitation.expiresAt <= new Date();
    return {
      organization: {
        name: organization.name,
        logoUrl: buildImageUrl(
          this.config.media.cloudinary?.cloudName,
          organization.logo,
          'c_fill,w_256,h_256,f_auto,q_auto',
        ),
      },
      role: { name: role?.name ?? 'Member' },
      inviterName: inviter?.name ?? null,
      emailHint: maskEmail(invitation.email),
      status: expired ? 'expired' : invitation.status,
      expiresAt: invitation.expiresAt.toISOString(),
    };
  }

  /**
   * Accepts an invitation for the signed-in user. The account's (verified)
   * email must equal the invited address. Exactly one acceptance can succeed:
   * the invitation flips pending -> accepted conditionally inside the same
   * transaction that creates or reactivates the membership.
   */
  async accept(
    token: string,
    userId: string,
    context: RequestContext,
  ): Promise<{ organizationId: string }> {
    const user = await UserModel.findById(userId).select('email emailVerifiedAt status').lean();
    if (!user?.emailVerifiedAt) {
      throw new AppError({
        statusCode: 403,
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Verify your email before accepting invitations',
      });
    }

    const tokenHash = this.hash(token);
    const invitation = await InvitationModel.findOne({ tokenHash }).lean();
    if (!invitation) throw invalidInvitation();
    if (invitation.status === 'pending' && invitation.expiresAt <= new Date()) {
      await InvitationModel.updateOne(
        { _id: invitation._id, status: 'pending' },
        { $set: { status: 'expired' } },
      );
      throw new AppError({
        statusCode: 400,
        code: 'INVITATION_EXPIRED',
        message: 'This invitation has expired. Ask for a new one.',
      });
    }
    if (invitation.status !== 'pending') throw invalidInvitation();
    if (invitation.email !== user.email) {
      throw new AppError({
        statusCode: 403,
        code: 'INVITATION_EMAIL_MISMATCH',
        message:
          'This invitation was sent to a different email address. Sign in with that address.',
      });
    }

    const organizationId = invitation.organizationId.toString();
    await runInTransaction(async (session) => {
      const claimed = await InvitationModel.updateOne(
        { _id: invitation._id, tokenHash, status: 'pending', expiresAt: { $gt: new Date() } },
        { $set: { status: 'accepted', acceptedAt: new Date(), acceptedBy: userId } },
        { session },
      );
      if (claimed.modifiedCount !== 1) throw invalidInvitation();

      // The role may have been deleted or changed since the invitation was sent.
      await this.loadOrgRole(organizationId, invitation.roleId.toString(), session);

      const existing = await MembershipModel.findOne({ organizationId, userId })
        .session(session)
        .lean();
      if (existing && existing.status !== 'removed') {
        throw new AppError({
          statusCode: 409,
          code: 'ALREADY_MEMBER',
          message: 'You are already a member of this organization',
        });
      }
      const fields = {
        roleId: invitation.roleId,
        status: 'active' as const,
        isOwner: false,
        joinedAt: new Date(),
        invitationId: invitation._id,
        invitedBy: invitation.invitedBy,
        suspendedAt: null,
        removedAt: null,
      };
      if (existing) {
        await MembershipModel.updateOne({ _id: existing._id }, { $set: fields }, { session });
      } else {
        await MembershipModel.create([{ organizationId, userId, ...fields }], { session });
      }
      await this.audit.record(
        {
          action: 'team.invitation_accepted',
          actorUserId: userId,
          organizationId,
          target: { type: 'invitation', id: invitation._id.toString() },
          context,
        },
        session,
      );
    });
    return { organizationId };
  }
}
