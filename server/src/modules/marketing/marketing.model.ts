import { CAMPAIGN_AUDIENCES, CAMPAIGN_STATUSES } from '@eventra/shared';
import { model, Schema, type InferSchemaType, type Types } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

/**
 * An organizer email campaign. draft → sending → sent | failed; draft → cancelled.
 * Recipients are frozen when the organizer confirms the send.
 */
const campaignSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, maxlength: 100 },
    subject: { type: String, required: true, maxlength: 120 },
    body: { type: String, required: true, maxlength: 5000 },
    audience: { type: String, enum: CAMPAIGN_AUDIENCES, required: true },
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', default: null },
    status: { type: String, enum: CAMPAIGN_STATUSES, default: 'draft' },
    recipientCount: { type: Number, default: 0 },
    sentCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    skippedCount: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    confirmedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    sentAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  { ...baseSchemaOptions, collection: 'campaigns' },
);
campaignSchema.index({ organizationId: 1, createdAt: -1 }, { name: 'org_recent' });
campaignSchema.index({ organizationId: 1, sentAt: -1 }, { name: 'org_sent' });

export type LeanCampaign = InferSchemaType<typeof campaignSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};
export const CampaignModel = model('Campaign', campaignSchema);

/** One row per frozen recipient: makes delivery resumable and exactly-once per person. */
const recipientSchema = new Schema(
  {
    campaignId: { type: Schema.Types.ObjectId, ref: 'Campaign', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['queued', 'sent', 'failed', 'skipped'], default: 'queued' },
    error: { type: String, default: null, maxlength: 200 },
    processedAt: { type: Date, default: null },
  },
  { ...baseSchemaOptions, collection: 'campaign_recipients' },
);
recipientSchema.index({ campaignId: 1, userId: 1 }, { unique: true, name: 'campaign_user_unique' });
recipientSchema.index({ campaignId: 1, status: 1 }, { name: 'campaign_status' });

export const CampaignRecipientModel = model('CampaignRecipient', recipientSchema);

/** A customer who opted out of one organization's marketing. */
const unsubscribeSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
  },
  { ...baseSchemaOptions, collection: 'marketing_unsubscribes' },
);
unsubscribeSchema.index(
  { userId: 1, organizationId: 1 },
  { unique: true, name: 'user_org_unique' },
);
unsubscribeSchema.index({ organizationId: 1 }, { name: 'org' });

export const MarketingUnsubscribeModel = model('MarketingUnsubscribe', unsubscribeSchema);
