import { ALL_PERMISSIONS, SYSTEM_ROLES, type SystemRoleKey } from '@eventra/shared';
import { model, Schema, type InferSchemaType } from 'mongoose';
import type { Logger } from 'pino';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

/**
 * Roles are permission sets. System roles (organizationId = null, `key` set)
 * are shared by every organization and synced from code at startup; custom
 * roles belong to one organization.
 */
const roleSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    key: { type: String, default: null },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 50 },
    description: { type: String, default: null, trim: true, maxlength: 300 },
    permissions: {
      type: [{ type: String, enum: ALL_PERMISSIONS }],
      default: [],
    },
    isSystem: { type: Boolean, required: true, default: false },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  baseSchemaOptions,
);

roleSchema.index(
  { key: 1 },
  { unique: true, name: 'system_key_unique', partialFilterExpression: { isSystem: true } },
);
roleSchema.index(
  { organizationId: 1, name: 1 },
  {
    unique: true,
    name: 'org_role_name_unique',
    collation: { locale: 'en', strength: 2 },
    partialFilterExpression: { isSystem: false },
  },
);

export type Role = InferSchemaType<typeof roleSchema>;
export const RoleModel = model('Role', roleSchema, 'roles');

/**
 * Upserts the system roles from the shared definition so code and database
 * never disagree about what each system role may do. Idempotent.
 */
export async function syncSystemRoles(logger?: Logger): Promise<void> {
  for (const role of SYSTEM_ROLES) {
    await RoleModel.updateOne(
      { isSystem: true, key: role.key },
      {
        $set: {
          name: role.name,
          description: role.description,
          permissions: [...role.permissions],
        },
        $setOnInsert: { isSystem: true, key: role.key, organizationId: null },
      },
      { upsert: true },
    );
  }
  logger?.debug({ roles: SYSTEM_ROLES.length }, 'System roles synchronized');
}

export async function getSystemRoleId(key: SystemRoleKey): Promise<string> {
  const role = await RoleModel.findOne({ isSystem: true, key }).select('_id').lean();
  if (!role) throw new Error(`System role "${key}" is missing; run syncSystemRoles() at startup`);
  return role._id.toString();
}
