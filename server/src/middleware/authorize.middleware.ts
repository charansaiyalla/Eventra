import type { Permission } from '@eventra/shared';
import type { Request, RequestHandler } from 'express';
import { isValidObjectId } from 'mongoose';

import { MembershipModel } from '../modules/organizations/membership.model.js';
import { OrganizationModel } from '../modules/organizations/organization.model.js';
import { RoleModel } from '../modules/organizations/role.model.js';
import { AppError } from '../utils/app-error.js';

import { requireAuth } from './authenticate.middleware.js';

/** Authorization context for one organization, resolved fresh from the database per request. */
export interface OrganizationContext {
  organizationId: string;
  organizationStatus: 'active' | 'suspended';
  membershipId: string;
  roleId: string;
  roleKey: string | null;
  roleName: string;
  permissions: ReadonlySet<Permission>;
  isOwner: boolean;
}

const notFound = () =>
  new AppError({
    statusCode: 404,
    code: 'ORGANIZATION_NOT_FOUND',
    message: 'Organization not found',
  });

export const forbidden = (message = "You don't have permission to do this") =>
  new AppError({ statusCode: 403, code: 'FORBIDDEN', message });

interface AuthorizeOptions {
  /** Allow the request while the organization is suspended (read-only endpoints). */
  allowSuspendedOrganization?: boolean;
}

/**
 * Organization-scoped authorization. Runs after `authenticate`.
 *
 * 1. The organization ID comes from the URL, never trusted on its own: the
 *    caller must have an ACTIVE membership in that organization, looked up by
 *    (organizationId, authenticated userId). Non-members get 404, so other
 *    tenants can't even learn that an organization exists.
 * 2. The role and its permissions are loaded from the database on every
 *    request: role changes, suspensions and removals apply immediately.
 * 3. Every listed permission is required (403 otherwise).
 * 4. A suspended organization is read-only.
 */
export function authorize(
  permissions: Permission | Permission[],
  options: AuthorizeOptions = {},
): RequestHandler {
  const required = Array.isArray(permissions) ? permissions : [permissions];

  return async (req, _res, next) => {
    const { userId } = requireAuth(req);
    const raw: unknown = req.params.organizationId;
    const organizationId = typeof raw === 'string' && isValidObjectId(raw) ? raw : null;
    if (!organizationId) throw notFound();

    const membership = await MembershipModel.findOne({ organizationId, userId })
      .select('status roleId isOwner')
      .lean();
    if (!membership || membership.status === 'removed' || membership.status === 'invited')
      throw notFound();
    if (membership.status === 'suspended') {
      throw new AppError({
        statusCode: 403,
        code: 'MEMBERSHIP_SUSPENDED',
        message: 'Your access to this organization is suspended',
      });
    }

    const [organization, role] = await Promise.all([
      OrganizationModel.findById(organizationId).select('status').lean(),
      RoleModel.findById(membership.roleId)
        .select('key name permissions organizationId isSystem')
        .lean(),
    ]);
    if (!organization) throw notFound();
    // A custom role must belong to this very organization (defence in depth).
    if (!role || (!role.isSystem && role.organizationId?.toString() !== organizationId)) {
      throw forbidden();
    }
    if (organization.status === 'suspended' && !options.allowSuspendedOrganization) {
      throw new AppError({
        statusCode: 403,
        code: 'ORGANIZATION_SUSPENDED',
        message: 'This organization is suspended. Changes are disabled.',
      });
    }

    const granted = new Set(role.permissions);
    if (!required.every((permission) => granted.has(permission))) throw forbidden();

    req.organization = {
      organizationId,
      organizationStatus: organization.status,
      membershipId: membership._id.toString(),
      roleId: role._id.toString(),
      roleKey: role.key ?? null,
      roleName: role.name,
      permissions: granted,
      isOwner: membership.isOwner,
    };
    next();
  };
}

export function requireOrganization(req: Request): OrganizationContext {
  if (!req.organization) throw forbidden();
  return req.organization;
}

/** Platform-level check for Super Admin endpoints (not organization roles). */
export const requirePlatformAdmin: RequestHandler = (req, _res, next) => {
  if (requireAuth(req).platformRole !== 'super_admin') throw forbidden();
  next();
};
