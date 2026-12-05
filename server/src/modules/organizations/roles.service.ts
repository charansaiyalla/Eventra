import type { Permission, RoleSummary } from '@eventra/shared';
import mongoose from 'mongoose';

import { runInTransaction } from '../../infrastructure/database/transaction.js';
import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';

import { assertAssignable, assertWithinAuthority, isWithinAuthority } from './authority.js';
import { InvitationModel } from './invitation.model.js';
import { MembershipModel } from './membership.model.js';
import { RoleModel } from './role.model.js';

export const MAX_CUSTOM_ROLES = 25;

const roleNotFound = () =>
  new AppError({ statusCode: 404, code: 'ROLE_NOT_FOUND', message: 'Role not found' });

function isDuplicateName(err: unknown): boolean {
  return err instanceof mongoose.mongo.MongoServerError && err.code === 11000;
}

const duplicateName = () =>
  new AppError({
    statusCode: 409,
    code: 'ROLE_NAME_TAKEN',
    message: 'A role with this name already exists',
  });

/** System roles (shared, read-only) plus the organization's custom roles. */
export class RolesService {
  constructor(private readonly audit: AuditService) {}

  async list(ctx: OrganizationContext): Promise<RoleSummary[]> {
    const roles = await RoleModel.find({
      $or: [{ isSystem: true }, { organizationId: ctx.organizationId }],
    })
      .sort({ isSystem: -1, createdAt: 1 })
      .lean();
    const counts = await MembershipModel.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>(
      [
        {
          $match: {
            organizationId: new mongoose.Types.ObjectId(ctx.organizationId),
            status: { $in: ['active', 'suspended'] },
          },
        },
        { $group: { _id: '$roleId', count: { $sum: 1 } } },
      ],
    );
    const countById = new Map(counts.map((c) => [c._id.toString(), c.count]));
    const canManageRoles = ctx.permissions.has('role.manage');

    return roles.map((role) => ({
      id: role._id.toString(),
      key: role.key ?? null,
      name: role.name,
      description: role.description ?? null,
      isSystem: role.isSystem,
      permissions: role.permissions,
      memberCount: countById.get(role._id.toString()) ?? 0,
      assignable: role.key !== 'owner' && isWithinAuthority(ctx, role.permissions),
      editable: !role.isSystem && canManageRoles && isWithinAuthority(ctx, role.permissions),
    }));
  }

  private async loadCustom(ctx: OrganizationContext, roleId: string) {
    if (!mongoose.isValidObjectId(roleId)) throw roleNotFound();
    const role = await RoleModel.findOne({
      _id: roleId,
      organizationId: ctx.organizationId,
    }).lean();
    if (!role) {
      // System roles exist but are never editable.
      if (await RoleModel.exists({ _id: roleId, isSystem: true })) {
        throw new AppError({
          statusCode: 403,
          code: 'SYSTEM_ROLE_READ_ONLY',
          message: "System roles can't be changed",
        });
      }
      throw roleNotFound();
    }
    return role;
  }

  async create(
    ctx: OrganizationContext,
    actorId: string,
    input: { name: string; description?: string | null; permissions: Permission[] },
    context: RequestContext,
  ): Promise<RoleSummary> {
    assertWithinAuthority(ctx, input.permissions);
    if (
      (await RoleModel.countDocuments({ organizationId: ctx.organizationId })) >= MAX_CUSTOM_ROLES
    ) {
      throw new AppError({
        statusCode: 409,
        code: 'ROLE_LIMIT_REACHED',
        message: `Up to ${MAX_CUSTOM_ROLES} custom roles`,
      });
    }
    let role;
    try {
      role = await RoleModel.create({
        organizationId: ctx.organizationId,
        name: input.name,
        description: input.description ?? null,
        permissions: [...new Set(input.permissions)],
        isSystem: false,
        createdBy: actorId,
      });
    } catch (err) {
      if (isDuplicateName(err)) throw duplicateName();
      throw err;
    }
    await this.audit.record({
      action: 'team.role_created',
      actorUserId: actorId,
      organizationId: ctx.organizationId,
      target: { type: 'role', id: role._id.toString() },
      metadata: { name: role.name, permissions: role.permissions },
      context,
    });
    return (await this.list(ctx)).find((r) => r.id === role._id.toString())!;
  }

  async update(
    ctx: OrganizationContext,
    actorId: string,
    roleId: string,
    input: { name?: string; description?: string | null; permissions?: Permission[] },
    context: RequestContext,
  ): Promise<RoleSummary> {
    const role = await this.loadCustom(ctx, roleId);
    // Can't edit a role that already exceeds your authority, nor raise one above it.
    assertWithinAuthority(ctx, role.permissions);
    if (input.permissions) assertWithinAuthority(ctx, input.permissions);

    try {
      await RoleModel.updateOne(
        { _id: roleId, organizationId: ctx.organizationId },
        {
          $set: {
            ...(input.name !== undefined && { name: input.name }),
            ...(input.description !== undefined && { description: input.description }),
            ...(input.permissions && { permissions: [...new Set(input.permissions)] }),
          },
        },
      );
    } catch (err) {
      if (isDuplicateName(err)) throw duplicateName();
      throw err;
    }
    await this.audit.record({
      action: 'team.role_updated',
      actorUserId: actorId,
      organizationId: ctx.organizationId,
      target: { type: 'role', id: roleId },
      metadata: { before: role.permissions, after: input.permissions ?? role.permissions },
      context,
    });
    return (await this.list(ctx)).find((r) => r.id === roleId)!;
  }

  /**
   * Deletes a custom role. If members or pending invitations use it, a
   * replacement role (that the actor may assign) is required; they are moved
   * to it in the same transaction.
   */
  async remove(
    ctx: OrganizationContext,
    actorId: string,
    roleId: string,
    reassignToRoleId: string | undefined,
    context: RequestContext,
  ): Promise<{ reassigned: number }> {
    const role = await this.loadCustom(ctx, roleId);
    assertWithinAuthority(ctx, role.permissions);

    const [members, invitations] = await Promise.all([
      MembershipModel.countDocuments({
        organizationId: ctx.organizationId,
        roleId,
        status: { $in: ['active', 'suspended'] },
      }),
      InvitationModel.countDocuments({
        organizationId: ctx.organizationId,
        roleId,
        status: 'pending',
      }),
    ]);

    let target: { _id: mongoose.Types.ObjectId } | null = null;
    if (members + invitations > 0) {
      if (!reassignToRoleId) {
        throw new AppError({
          statusCode: 409,
          code: 'ROLE_IN_USE',
          message: 'This role is in use. Choose a role to move its members to.',
          details: { members, invitations },
        });
      }
      if (reassignToRoleId === roleId || !mongoose.isValidObjectId(reassignToRoleId))
        throw roleNotFound();
      const replacement = await RoleModel.findOne({
        _id: reassignToRoleId,
        $or: [{ isSystem: true }, { organizationId: ctx.organizationId }],
      }).lean();
      if (!replacement) throw roleNotFound();
      assertAssignable(ctx, replacement);
      target = replacement;
    }

    await runInTransaction(async (session) => {
      if (target) {
        await MembershipModel.updateMany(
          { organizationId: ctx.organizationId, roleId, status: { $ne: 'removed' } },
          { $set: { roleId: target._id } },
          { session },
        );
        await InvitationModel.updateMany(
          { organizationId: ctx.organizationId, roleId, status: 'pending' },
          { $set: { roleId: target._id } },
          { session },
        );
      }
      await RoleModel.deleteOne(
        { _id: roleId, organizationId: ctx.organizationId, isSystem: false },
        { session },
      );
      await this.audit.record(
        {
          action: 'team.role_deleted',
          actorUserId: actorId,
          organizationId: ctx.organizationId,
          target: { type: 'role', id: roleId },
          metadata: {
            name: role.name,
            reassignedTo: target?._id.toString() ?? null,
            members,
            invitations,
          },
          context,
        },
        session,
      );
    });
    return { reassigned: members + invitations };
  }
}
