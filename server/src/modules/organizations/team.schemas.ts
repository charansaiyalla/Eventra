import { ALL_PERMISSIONS } from '@eventra/shared';
import { z } from 'zod';

import { emailSchema, opaqueTokenSchema } from '../auth/auth.schemas.js';

const objectId = z.string().regex(/^[a-f0-9]{24}$/, 'Invalid id');

export const membershipParamsSchema = z.object({
  organizationId: objectId,
  membershipId: objectId,
});
export const invitationParamsSchema = z.object({
  organizationId: objectId,
  invitationId: objectId,
});
export const roleParamsSchema = z.object({ organizationId: objectId, roleId: objectId });

export const inviteSchema = z.strictObject({ email: emailSchema, roleId: objectId });
export const changeRoleSchema = z.strictObject({ roleId: objectId });
export const transferOwnershipSchema = z.strictObject({ membershipId: objectId });
export const invitationTokenSchema = z.strictObject({ token: opaqueTokenSchema });

/** Only catalog permissions; unknown strings (e.g. "ownership.transfer") are rejected. */
const permissionList = z
  .array(z.enum(ALL_PERMISSIONS as [string, ...string[]]))
  .max(ALL_PERMISSIONS.length)
  .transform((values) => [...new Set(values)]);

const roleName = z
  .string()
  .trim()
  .min(2)
  .max(50)
  .regex(/^[^\p{Cc}]+$/u, 'Contains invalid characters')
  // System role names stay unambiguous.
  .refine((name) => !['owner', 'admin'].includes(name.toLowerCase()), 'This name is reserved');

export const createRoleSchema = z.strictObject({
  name: roleName,
  description: z.string().trim().max(300).nullable().optional(),
  permissions: permissionList.refine((list) => list.length > 0, 'Choose at least one permission'),
});

export const updateRoleSchema = z
  .strictObject({
    name: roleName.optional(),
    description: z.string().trim().max(300).nullable().optional(),
    permissions: permissionList
      .refine((list) => list.length > 0, 'Choose at least one permission')
      .optional(),
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'Nothing to update',
  });

export const deleteRoleQuerySchema = z.object({ reassignTo: objectId.optional() });
