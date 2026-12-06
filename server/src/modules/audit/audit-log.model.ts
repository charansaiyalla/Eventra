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

// Immutable: the application can only insert. Any update or delete through the
// model fails loudly (retention, if ever needed, is an operator task in the database).
const immutable = () => {
  throw new Error('Audit log entries are immutable');
};
for (const op of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
] as const) {
  auditLogSchema.pre(op, immutable);
}
auditLogSchema.pre('save', function (this: { isNew: boolean }) {
  if (!this.isNew) throw new Error('Audit log entries are immutable');
});
auditLogSchema.index({ targetType: 1, targetId: 1, createdAt: -1 }, { name: 'target_recent' });

export type AuditLog = InferSchemaType<typeof auditLogSchema>;

export const AuditLogModel = model('AuditLog', auditLogSchema, 'auditlogs');
