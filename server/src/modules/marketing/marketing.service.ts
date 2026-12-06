import { createHmac, timingSafeEqual } from 'node:crypto';

import {
  CAMPAIGN_LIMITS,
  type Campaign,
  type CampaignInput,
  type CampaignPreview,
  type CouponPerformance,
  type PaginatedResult,
} from '@eventra/shared';
import { Types } from 'mongoose';
import type { Logger } from 'pino';

import { runInTransaction } from '../../infrastructure/database/transaction.js';
import type { EmailService } from '../../infrastructure/email/email.service.js';
import { campaignTemplate } from '../../infrastructure/email/templates/commerce-emails.js';
import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { paginationMeta, toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import { BookingModel } from '../bookings/booking.model.js';
import { CouponModel, CouponRedemptionModel } from '../coupons/coupon.model.js';
import { IssuedTicketModel } from '../digital-tickets/issued-ticket.model.js';
import { EventModel } from '../events/event.model.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { OrganizationModel } from '../organizations/organization.model.js';
import type { OutboxService } from '../outbox/outbox.service.js';
import { UserModel } from '../users/user.model.js';

import {
  CampaignModel,
  CampaignRecipientModel,
  MarketingUnsubscribeModel,
  type LeanCampaign,
} from './marketing.model.js';

const DAY = 86_400_000;
const BATCH = 50;
const campaignNotFound = () => AppError.notFound('Campaign not found', 'CAMPAIGN_NOT_FOUND');
const eventNotFound = () => AppError.notFound('Event not found', 'EVENT_NOT_FOUND');

/**
 * Marketing: coupon performance (reusing Module 17 coupons) and email
 * campaigns. Campaigns reach ONLY customers of the organization who gave
 * marketing consent, haven't unsubscribed from it and have an active account.
 * Sending requires a preview and an explicit confirmation of the recipient
 * count; delivery runs in batches via the outbox (resumable, exactly once per
 * recipient: per-recipient rows + Resend idempotency keys).
 */
export class MarketingService {
  constructor(
    private readonly email: EmailService,
    private readonly outbox: OutboxService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly logger: Logger,
    private readonly clientUrl: string,
    private readonly secret: string,
  ) {
    outbox.register('campaign.deliver', (payload) =>
      this.deliverBatch(String(payload.campaignId)).then(() => undefined),
    );
  }

  private sendGuard: (organizationId: string) => Promise<void> = () => Promise.resolve();

  /** Feature flag + plan limit checks (Module 24). */
  setSendGuard(guard: (organizationId: string) => Promise<void>): void {
    this.sendGuard = guard;
  }

  // --- Coupons ---------------------------------------------------------------------------

  async couponPerformance(org: OrganizationContext): Promise<CouponPerformance[]> {
    const coupons = await CouponModel.find({ organizationId: org.organizationId })
      .select('code isActive totalRedemptionLimit')
      .sort({ createdAt: -1 })
      .lean();
    const ids = coupons.map((c) => c._id);
    const [redemptions, revenue] = await Promise.all([
      CouponRedemptionModel.aggregate<{ _id: Types.ObjectId; n: number; discount: number }>([
        { $match: { couponId: { $in: ids }, status: 'redeemed' } },
        { $group: { _id: '$couponId', n: { $sum: 1 }, discount: { $sum: '$discount' } } },
      ]),
      BookingModel.aggregate<{ _id: Types.ObjectId; v: number }>([
        { $match: { 'coupon.couponId': { $in: ids }, confirmedAt: { $ne: null } } },
        { $group: { _id: '$coupon.couponId', v: { $sum: '$totalAmount' } } },
      ]),
    ]);
    const red = new Map(redemptions.map((r) => [r._id.toString(), r]));
    const rev = new Map(revenue.map((r) => [r._id.toString(), r.v]));
    return coupons.map((c) => ({
      couponId: c._id.toString(),
      code: c.code,
      isActive: c.isActive,
      redemptions: red.get(c._id.toString())?.n ?? 0,
      discountGiven: red.get(c._id.toString())?.discount ?? 0,
      bookingRevenue: rev.get(c._id.toString()) ?? 0,
      limit: c.totalRedemptionLimit ?? null,
    }));
  }

  // --- Unsubscribe tokens -------------------------------------------------------------------

  unsubscribeToken(userId: string, organizationId: string): string {
    const payload = Buffer.from(`${userId}.${organizationId}`).toString('base64url');
    const sig = createHmac('sha256', this.secret).update(`unsub:${payload}`).digest('base64url');
    return `${payload}.${sig}`;
  }

  private parseToken(token: string): { userId: string; organizationId: string } {
    const invalid = () =>
      AppError.badRequest('This unsubscribe link is invalid', 'INVALID_UNSUBSCRIBE_TOKEN');
    const [payload, sig] = token.split('.');
    if (!payload || !sig) throw invalid();
    const expected = createHmac('sha256', this.secret).update(`unsub:${payload}`).digest();
    const given = Buffer.from(sig, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw invalid();
    const [userId, organizationId] = Buffer.from(payload, 'base64url').toString().split('.');
    if (
      !userId ||
      !organizationId ||
      !Types.ObjectId.isValid(userId) ||
      !Types.ObjectId.isValid(organizationId)
    )
      throw invalid();
    return { userId, organizationId };
  }

  async unsubscribeInfo(token: string): Promise<{ organizationName: string }> {
    const { organizationId } = this.parseToken(token);
    const org = await OrganizationModel.findById(organizationId).select('name').lean();
    return { organizationName: org?.name ?? 'this organizer' };
  }

  /** One click, no login (the signed token is the proof). Idempotent. */
  async unsubscribe(token: string): Promise<{ organizationName: string }> {
    const { userId, organizationId } = this.parseToken(token);
    await MarketingUnsubscribeModel.updateOne(
      { userId, organizationId },
      { $setOnInsert: { userId, organizationId } },
      { upsert: true },
    );
    await this.audit.record({
      action: 'marketing.unsubscribed',
      actorUserId: userId,
      organizationId,
      target: { type: 'organization', id: organizationId },
    });
    return this.unsubscribeInfo(token);
  }

  // --- Campaigns ---------------------------------------------------------------------------

  private async dto(c: LeanCampaign): Promise<Campaign> {
    const event = c.eventId ? await EventModel.findById(c.eventId).select('title').lean() : null;
    return {
      id: c._id.toString(),
      name: c.name,
      subject: c.subject,
      body: c.body,
      audience: c.audience,
      eventId: c.eventId?.toString() ?? null,
      eventTitle: event?.title ?? null,
      status: c.status,
      recipientCount: c.recipientCount,
      sentCount: c.sentCount,
      failedCount: c.failedCount,
      skippedCount: c.skippedCount,
      createdAt: c.createdAt.toISOString(),
      sentAt: c.sentAt?.toISOString() ?? null,
      completedAt: c.completedAt?.toISOString() ?? null,
    };
  }

  private async load(org: OrganizationContext, id: string): Promise<LeanCampaign> {
    const c = await CampaignModel.findOne({
      _id: toObjectId(id, campaignNotFound),
      organizationId: org.organizationId,
    }).lean();
    if (!c) throw campaignNotFound();
    return c;
  }

  private async validateInput(org: OrganizationContext, input: CampaignInput) {
    if (input.audience === 'event_attendees' && !input.eventId) {
      throw AppError.badRequest('Choose the event whose attendees to email', 'EVENT_REQUIRED');
    }
    if (input.eventId) {
      const exists = await EventModel.exists({
        _id: toObjectId(input.eventId, eventNotFound),
        organizationId: org.organizationId,
      });
      if (!exists) throw eventNotFound();
    }
  }

  async list(
    org: OrganizationContext,
    page: number,
    limit: number,
  ): Promise<PaginatedResult<Campaign>> {
    const filter = { organizationId: org.organizationId };
    const [docs, total] = await Promise.all([
      CampaignModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      CampaignModel.countDocuments(filter),
    ]);
    return {
      items: await Promise.all(docs.map((d) => this.dto(d as LeanCampaign))),
      pagination: paginationMeta(page, limit, total),
    };
  }

  async get(org: OrganizationContext, id: string): Promise<Campaign> {
    return this.dto(await this.load(org, id));
  }

  async create(org: OrganizationContext, actorId: string, input: CampaignInput): Promise<Campaign> {
    await this.validateInput(org, input);
    const doc = await CampaignModel.create({
      organizationId: org.organizationId,
      name: input.name,
      subject: input.subject,
      body: input.body,
      audience: input.audience,
      eventId: input.eventId ?? null,
      createdBy: actorId,
    });
    return this.dto(doc.toObject());
  }

  async update(org: OrganizationContext, id: string, input: CampaignInput): Promise<Campaign> {
    await this.validateInput(org, input);
    const updated = await CampaignModel.findOneAndUpdate(
      {
        _id: toObjectId(id, campaignNotFound),
        organizationId: org.organizationId,
        status: 'draft',
      },
      {
        $set: {
          name: input.name,
          subject: input.subject,
          body: input.body,
          audience: input.audience,
          eventId: input.eventId ?? null,
        },
      },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) {
      await this.load(org, id);
      throw AppError.conflict('Only drafts can be edited', 'CAMPAIGN_NOT_DRAFT');
    }
    return this.dto(updated);
  }

  async cancel(org: OrganizationContext, actorId: string, id: string): Promise<Campaign> {
    const updated = await CampaignModel.findOneAndUpdate(
      {
        _id: toObjectId(id, campaignNotFound),
        organizationId: org.organizationId,
        status: 'draft',
      },
      { $set: { status: 'cancelled' } },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) {
      await this.load(org, id);
      throw AppError.conflict('Only drafts can be cancelled', 'CAMPAIGN_NOT_DRAFT');
    }
    await this.audit.record({
      action: 'campaign.cancelled',
      actorUserId: actorId,
      organizationId: org.organizationId,
      target: { type: 'campaign', id },
    });
    return this.dto(updated);
  }

  /** Every customer in the audience, then who may actually be emailed. */
  private async audience(campaign: LeanCampaign) {
    let candidates: Types.ObjectId[];
    if (campaign.audience === 'event_attendees') {
      candidates = await IssuedTicketModel.distinct('userId', {
        eventId: campaign.eventId,
        organizationId: campaign.organizationId,
        status: { $in: ['valid', 'used'] },
      });
    } else {
      candidates = await BookingModel.distinct('userId', {
        organizationId: campaign.organizationId,
        confirmedAt: { $ne: null },
      });
    }
    const [active, consenting, unsubscribed] = await Promise.all([
      UserModel.find({ _id: { $in: candidates }, status: 'active' })
        .select('_id')
        .lean(),
      this.notifications.marketingConsenting(candidates),
      MarketingUnsubscribeModel.find({
        organizationId: campaign.organizationId,
        userId: { $in: candidates },
      })
        .select('userId')
        .lean(),
    ]);
    const unsub = new Set(unsubscribed.map((u) => u.userId.toString()));
    const eligible = active
      .map((u) => u._id)
      .filter((id) => consenting.has(id.toString()) && !unsub.has(id.toString()));
    return {
      eligible,
      excludedNoConsent: candidates.filter((id) => !consenting.has(id.toString())).length,
      excludedUnsubscribed: unsub.size,
    };
  }

  private async render(campaign: LeanCampaign, userId: string) {
    const [org, event] = await Promise.all([
      OrganizationModel.findById(campaign.organizationId).select('name').lean(),
      campaign.eventId ? EventModel.findById(campaign.eventId).select('slug status').lean() : null,
    ]);
    return campaignTemplate({
      organizationName: org?.name ?? 'An organizer',
      subject: campaign.subject,
      body: campaign.body,
      eventUrl:
        event?.status === 'published'
          ? new URL(`/events/${event.slug}`, this.clientUrl).toString()
          : null,
      unsubscribeUrl: new URL(
        `/unsubscribe?token=${encodeURIComponent(this.unsubscribeToken(userId, campaign.organizationId.toString()))}`,
        this.clientUrl,
      ).toString(),
    });
  }

  async preview(org: OrganizationContext, actorId: string, id: string): Promise<CampaignPreview> {
    const campaign = await this.load(org, id);
    const [rendered, audience] = await Promise.all([
      this.render(campaign, actorId),
      this.audience(campaign),
    ]);
    return {
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      eligibleRecipients: audience.eligible.length,
      excludedNoConsent: audience.excludedNoConsent,
      excludedUnsubscribed: audience.excludedUnsubscribed,
    };
  }

  /**
   * Confirmed send. `expectedRecipients` must equal the current eligible count
   * (what the organizer just saw in the preview), so nobody sends to an
   * audience they haven't seen. Limited to CAMPAIGN_LIMITS.sendsPerDay per organization.
   */
  async send(
    org: OrganizationContext,
    actorId: string,
    id: string,
    expectedRecipients: number,
    context: RequestContext,
    now = new Date(),
  ): Promise<Campaign> {
    const campaign = await this.load(org, id);
    await this.sendGuard(org.organizationId);
    if (campaign.status !== 'draft')
      throw AppError.conflict('This campaign was already sent', 'CAMPAIGN_NOT_DRAFT');
    const recent = await CampaignModel.countDocuments({
      organizationId: org.organizationId,
      sentAt: { $gte: new Date(now.getTime() - DAY) },
    });
    if (recent >= CAMPAIGN_LIMITS.sendsPerDay) {
      throw new AppError({
        statusCode: 429,
        code: 'CAMPAIGN_RATE_LIMITED',
        message: `At most ${CAMPAIGN_LIMITS.sendsPerDay} campaigns can be sent per 24 hours`,
      });
    }
    const { eligible } = await this.audience(campaign);
    if (eligible.length !== expectedRecipients) {
      throw new AppError({
        statusCode: 409,
        code: 'RECIPIENTS_CHANGED',
        message: 'The audience changed since the preview. Preview again before sending.',
        details: { eligibleRecipients: eligible.length },
      });
    }
    if (eligible.length === 0) {
      throw AppError.badRequest(
        'No customer in this audience can receive marketing email',
        'NO_RECIPIENTS',
      );
    }
    await runInTransaction(async (session) => {
      const flipped = await CampaignModel.updateOne(
        { _id: campaign._id, status: 'draft' },
        {
          $set: {
            status: 'sending',
            recipientCount: eligible.length,
            sentAt: now,
            confirmedBy: new Types.ObjectId(actorId),
          },
        },
        { session },
      );
      if (flipped.modifiedCount !== 1)
        throw AppError.conflict('This campaign was already sent', 'CAMPAIGN_NOT_DRAFT');
      await CampaignRecipientModel.insertMany(
        eligible.map((userId) => ({ campaignId: campaign._id, userId })),
        { session },
      );
      await this.outbox.enqueue(
        session,
        'campaign.deliver',
        { campaignId: id },
        `campaign-deliver:${id}:0`,
      );
      await this.audit.record(
        {
          action: 'campaign.sent',
          actorUserId: actorId,
          organizationId: org.organizationId,
          target: { type: 'campaign', id },
          metadata: { recipients: eligible.length, audience: campaign.audience },
          context,
        },
        session,
      );
    });
    return this.get(org, id);
  }

  /** Delivers up to BATCH queued recipients, then schedules the next batch or finishes. */
  async deliverBatch(campaignId: string): Promise<void> {
    const campaign = (await CampaignModel.findById(campaignId).lean()) as LeanCampaign | null;
    if (campaign?.status !== 'sending') return;
    const queued = await CampaignRecipientModel.find({ campaignId: campaign._id, status: 'queued' })
      .limit(BATCH)
      .lean();
    const userIds = queued.map((q) => q.userId);
    const [users, consenting, unsubscribed] = await Promise.all([
      UserModel.find({ _id: { $in: userIds } })
        .select('email status')
        .lean(),
      this.notifications.marketingConsenting(userIds),
      MarketingUnsubscribeModel.find({
        organizationId: campaign.organizationId,
        userId: { $in: userIds },
      })
        .select('userId')
        .lean(),
    ]);
    const userBy = new Map(users.map((u) => [u._id.toString(), u]));
    const unsub = new Set(unsubscribed.map((u) => u.userId.toString()));

    for (const recipient of queued) {
      const key = recipient.userId.toString();
      const user = userBy.get(key);
      // Consent can be withdrawn after the send was confirmed: re-check per person.
      if (!user || user.status !== 'active' || !consenting.has(key) || unsub.has(key)) {
        await CampaignRecipientModel.updateOne(
          { _id: recipient._id, status: 'queued' },
          { $set: { status: 'skipped', processedAt: new Date() } },
        );
        continue;
      }
      try {
        await this.email.send({
          to: user.email,
          category: 'marketing_campaign',
          idempotencyKey: `campaign-${campaignId}-${key}`,
          email: await this.render(campaign, key),
        });
        await CampaignRecipientModel.updateOne(
          { _id: recipient._id, status: 'queued' },
          { $set: { status: 'sent', processedAt: new Date() } },
        );
      } catch (err) {
        this.logger.warn({ err, campaignId }, 'campaign email failed');
        await CampaignRecipientModel.updateOne(
          { _id: recipient._id, status: 'queued' },
          {
            $set: {
              status: 'failed',
              processedAt: new Date(),
              error: err instanceof Error ? err.message.slice(0, 200) : 'send failed',
            },
          },
        );
      }
    }

    const counts = await CampaignRecipientModel.aggregate<{ _id: string; n: number }>([
      { $match: { campaignId: campaign._id } },
      { $group: { _id: '$status', n: { $sum: 1 } } },
    ]);
    const n = (s: string) => counts.find((c) => c._id === s)?.n ?? 0;
    const remaining = n('queued');
    const done = remaining === 0;
    await CampaignModel.updateOne(
      { _id: campaign._id, status: 'sending' },
      {
        $set: {
          sentCount: n('sent'),
          failedCount: n('failed'),
          skippedCount: n('skipped'),
          ...(done && {
            status: n('sent') === 0 && n('failed') > 0 ? 'failed' : 'sent',
            completedAt: new Date(),
          }),
        },
      },
    );
    if (!done) {
      const processed = n('sent') + n('failed') + n('skipped');
      await this.outbox.enqueue(
        null,
        'campaign.deliver',
        { campaignId },
        `campaign-deliver:${campaignId}:${processed}`,
      );
    }
  }
}
