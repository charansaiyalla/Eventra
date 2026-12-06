import { model, Schema } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

export const AI_FEATURES = [
  'event_description',
  'marketing_copy',
  'sales_insights',
  'support_assistant',
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

export const AI_USAGE_STATUSES = ['success', 'error', 'limited', 'not_configured'] as const;

/**
 * One row per AI request: who, which feature, provider/model, tokens,
 * estimated cost and outcome. Prompts and responses are NOT stored. Kept 400 days.
 */
const aiUsageSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    feature: { type: String, enum: AI_FEATURES, required: true },
    provider: { type: String, default: null },
    model: { type: String, default: null },
    status: { type: String, enum: AI_USAGE_STATUSES, required: true },
    errorCode: { type: String, default: null, maxlength: 40 },
    inputTokens: { type: Number, default: 0, min: 0 },
    outputTokens: { type: Number, default: 0, min: 0 },
    /** Estimated cost in micro-USD (1e-6 USD), from configured per-token prices. */
    costMicroUsd: { type: Number, default: 0, min: 0 },
    latencyMs: { type: Number, default: 0, min: 0 },
  },
  { ...baseSchemaOptions, collection: 'ai_usage' },
);
aiUsageSchema.index({ userId: 1, createdAt: -1 }, { name: 'user_recent' });
aiUsageSchema.index({ organizationId: 1, createdAt: -1 }, { name: 'org_recent' });
aiUsageSchema.index({ createdAt: -1, feature: 1 }, { name: 'recent_feature' });
aiUsageSchema.index({ createdAt: 1 }, { name: 'ttl_400d', expireAfterSeconds: 400 * 86_400 });

export const AiUsageModel = model('AiUsage', aiUsageSchema);
