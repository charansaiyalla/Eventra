import type { Permission } from '@eventra/shared';

import { forbidden, type OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';

/**
 * Privilege-escalation rules, in one place:
 * 1. Nobody can grant what they don't hold: a role may be assigned, created or
 *    edited only if all its permissions are within the actor's own.
 * 2. Nobody can act on someone who holds more than they do (same rule applied
 *    to the target's current role).
 * 3. The owner is untouchable through ordinary team operations; ownership only
 *    moves via the dedicated transfer, and the owner role is never assignable.
 * 4. Members can't change their own membership (no self-promotion).
 */
export function isWithinAuthority(
  actor: OrganizationContext,
  permissions: readonly string[],
): boolean {
  return permissions.every((permission) => actor.permissions.has(permission as Permission));
}

export function assertWithinAuthority(
  actor: OrganizationContext,
  permissions: readonly string[],
): void {
  if (!isWithinAuthority(actor, permissions)) {
    throw new AppError({
      statusCode: 403,
      code: 'PRIVILEGE_ESCALATION',
      message: "You can't grant permissions you don't have yourself",
    });
  }
}

export function assertAssignable(
  actor: OrganizationContext,
  role: { key?: string | null; permissions: readonly string[] },
): void {
  if (role.key === 'owner') {
    throw new AppError({
      statusCode: 403,
      code: 'OWNER_ROLE_NOT_ASSIGNABLE',
      message: 'Ownership can only be transferred, not assigned',
    });
  }
  assertWithinAuthority(actor, role.permissions);
}

export function assertCanManage(
  actor: OrganizationContext,
  target: { membershipId: string; isOwner: boolean; rolePermissions: readonly string[] },
): void {
  if (target.isOwner) {
    throw new AppError({
      statusCode: 403,
      code: 'OWNER_PROTECTED',
      message: 'The owner can only be changed by transferring ownership',
    });
  }
  if (target.membershipId === actor.membershipId) {
    throw new AppError({
      statusCode: 403,
      code: 'SELF_MANAGEMENT_FORBIDDEN',
      message: "You can't change your own membership",
    });
  }
  if (!isWithinAuthority(actor, target.rolePermissions)) {
    throw forbidden("You can't manage a member with more permissions than you");
  }
}
