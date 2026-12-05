import { model, Schema, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

/**
 * Append-only record of security and organization actions. Never updated or
 * deleted by application code, and never contains secrets or tokens.
 */
const auditLogSchema = new Schema(
  {
    action: { type: String, required: true, maxlength: 80 },
    actorUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    targetType: { type: String, default: null, maxlength: 40 },
    targetId: { type: String, default: null, maxlength: 64 },
    /** Small, non-sensitive context (reason, changed field names, role ids, ...). */
    metadata: { type: Schema.Types.Mixed, default: {} },
    ipAddress: { type: String, default: null },
    requestId: { type: String, default: null },
  },
  { ...baseSchemaOptions, timestamps: { createdAt: true, updatedAt: false } },
);

auditLogSchema.index({ actorUserId: 1, createdAt: -1 }, { name: 'actor_recent' });
auditLogSchema.index({ organizationId: 1, createdAt: -1 }, { name: 'organization_recent' });
auditLogSchema.index({ action: 1, createdAt: -1 }, { name: 'action_recent' });

export type AuditLog = InferSchemaType<typeof auditLogSchema>;

export const AuditLogModel = model('AuditLog', auditLogSchema, 'auditlogs');
