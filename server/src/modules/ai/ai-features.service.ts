import {
  EVENT_LIMITS,
  formatPaise,
  type EventDescriptionDraft,
  type EventDescriptionInput,
  type InsightMetrics,
  type MarketingCopyDraft,
  type MarketingCopyInput,
  type SalesInsights,
  type SupportAnswer,
} from '@eventra/shared';
import { model, Schema, Types } from 'mongoose';
import { z } from 'zod';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';
import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { toObjectId } from '../../utils/mongo.js';
import type { AnalyticsService } from '../analytics/analytics.service.js';
import { BookingModel } from '../bookings/booking.model.js';
import { IssuedTicketModel } from '../digital-tickets/issued-ticket.model.js';
import { EventModel } from '../events/event.model.js';
import type { MarketingService } from '../marketing/marketing.service.js';
import { RefundModel } from '../refunds/refund.model.js';
import type { FinanceService } from '../studio/finance.service.js';

import { cleanText, INJECTION_RULES, unsupportedClaims, untrusted } from './ai-guard.js';
import type { AiService } from './ai.service.js';
import { KNOWLEDGE, retrieve, SUPPORT_LINKS } from './support-knowledge.js';

// --- Structured output schemas (validated by the SDK, then clamped below) ---------------

const DescriptionSchema = z.object({
  summary: z.string(),
  description: z.string(),
  highlights: z.array(z.string()),
  sellingPoints: z.array(z.string()),
  tags: z.array(z.string()),
  socialPost: z.string(),
});

const MarketingSchema = z.object({
  variations: z.array(z.object({ title: z.string().nullable(), body: z.string() })),
  notes: z.string().nullable(),
});

const InsightSchema = z.object({
  headline: z.string(),
  observations: z.array(
    z.object({ title: z.string(), detail: z.string(), metrics: z.array(z.string()) }),
  ),
  suggestions: z.array(z.object({ title: z.string(), detail: z.string() })),
  caveats: z.array(z.string()),
});

const SupportSchema = z.object({
  answer: z.string(),
  linkPaths: z.array(z.string()),
  escalate: z.boolean(),
});

const clip = (s: string, max: number) => cleanText(s, max);
const list = (items: string[], n: number, max: number) =>
  items
    .map((i) => clip(i, max))
    .filter(Boolean)
    .slice(0, n);

/** Cached sales insights (fresh for 6 hours, kept 7 days). Aggregates only, no personal data. */
const insightSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    key: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, required: true },
    generatedAt: { type: Date, required: true },
  },
  { ...baseSchemaOptions, collection: 'ai_insights' },
);
insightSchema.index({ organizationId: 1, key: 1 }, { unique: true, name: 'org_key_unique' });
insightSchema.index({ generatedAt: 1 }, { name: 'ttl_7d', expireAfterSeconds: 7 * 86_400 });
export const AiInsightModel = model('AiInsight', insightSchema);

const INSIGHT_FRESH_MS = 6 * 3_600_000;
const METRIC_KEYS = [
  'views',
  'uniqueVisitors',
  'checkoutsStarted',
  'confirmedBookings',
  'ticketsSold',
  'conversionRate',
  'ticketTypes',
  'events',
  'finance',
  'refundCount',
  'coupons',
  'checkin',
];

/**
 * Organizer and customer AI features. Each one sends the provider only what
 * the task needs (no customer names, emails or payment data for organizer
 * features), validates the structured result, and marks drafts as requiring
 * review. Nothing here saves, sends or publishes anything.
 */
export class AiFeaturesService {
  constructor(
    private readonly ai: AiService,
    private readonly analytics: AnalyticsService,
    private readonly finance: FinanceService,
    private readonly marketing: MarketingService,
    private readonly supportEmail: string | null,
  ) {}

  // --- Event description --------------------------------------------------------------------

  async eventDescription(
    org: OrganizationContext,
    userId: string,
    input: EventDescriptionInput,
  ): Promise<EventDescriptionDraft> {
    const facts = Object.fromEntries(
      Object.entries(input).map(([k, v]) => [k, typeof v === 'string' ? cleanText(v, 2_000) : v]),
    );
    const system = `You write event listings for Eventra, an event ticketing marketplace.
Write in the requested language and tone. Use ONLY facts present in the input: never invent venues, performers, speakers, sponsors, dates, times, prices, discounts, capacity, awards or quotes. If a detail is missing, write around it instead of guessing. No URLs, emails or phone numbers unless they appear in the input. No exaggerated or false scarcity claims.
Return: summary (one or two sentences, at most ${EVENT_LIMITS.summaryMax} characters), description (3-6 short paragraphs, plain text), highlights (3-6 short bullet phrases), sellingPoints (3-5 reasons to attend), tags (3-8 lowercase single words or short phrases), socialPost (one post under 400 characters, no hashtags spam).
${INJECTION_RULES}`;
    const { data } = await this.ai.generate(
      'event_description',
      { userId, organizationId: org.organizationId },
      {
        system,
        user: `Event details:\n${untrusted(facts)}`,
        schema: DescriptionSchema,
        maxTokens: 4_000,
      },
    );
    const draft = {
      summary: clip(data.summary, EVENT_LIMITS.summaryMax),
      description: clip(data.description, 5_000),
      highlights: list(data.highlights, 6, 160),
      sellingPoints: list(data.sellingPoints, 6, 200),
      tags: list(data.tags, EVENT_LIMITS.tagsMax, 30).map((t) => t.toLowerCase().replace(/^#/, '')),
      socialPost: clip(data.socialPost, 500),
    };
    if (!draft.summary || draft.description.length < 30) {
      throw new AppError({
        statusCode: 502,
        code: 'AI_INVALID_OUTPUT',
        message: 'The AI draft was too short. Please try again.',
      });
    }
    const outputText = [
      draft.summary,
      draft.description,
      ...draft.highlights,
      ...draft.sellingPoints,
      draft.socialPost,
    ].join('\n');
    return {
      ...draft,
      requiresReview: true,
      warnings: unsupportedClaims(outputText, JSON.stringify(facts)),
      model: this.ai.model ?? '',
      generatedAt: new Date().toISOString(),
    };
  }

  // --- Marketing copy -----------------------------------------------------------------------

  private async eventFacts(org: OrganizationContext, eventId: string | null | undefined) {
    if (!eventId) return null;
    const event = await EventModel.findOne({
      _id: toObjectId(eventId, () => AppError.notFound('Event not found', 'EVENT_NOT_FOUND')),
      organizationId: org.organizationId,
    })
      .select('title summary startsAt timezone location pricing status slug')
      .lean();
    if (!event) throw AppError.notFound('Event not found', 'EVENT_NOT_FOUND');
    const when = event.startsAt
      ? new Intl.DateTimeFormat('en-IN', {
          timeZone: event.timezone,
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        }).format(event.startsAt)
      : null;
    const p = event.pricing;
    return {
      title: event.title,
      summary: event.summary ?? null,
      dateTime: when,
      where:
        event.location?.type === 'online'
          ? 'Online'
          : [event.location?.venueName, event.location?.city].filter(Boolean).join(', ') || null,
      price:
        p?.minPrice === null || p?.minPrice === undefined
          ? null
          : p.minPrice === 0 && (p.maxPrice ?? 0) === 0
            ? 'Free'
            : p.minPrice === p.maxPrice
              ? formatPaise(p.minPrice, p.currency)
              : `${formatPaise(p.minPrice, p.currency)} – ${formatPaise(p.maxPrice ?? p.minPrice, p.currency)}`,
      status: event.status,
    };
  }

  async marketingCopy(
    org: OrganizationContext,
    userId: string,
    input: MarketingCopyInput,
  ): Promise<MarketingCopyDraft> {
    const event = await this.eventFacts(org, input.eventId);
    const request = {
      kind: input.kind,
      audience: input.audience ? cleanText(input.audience, 300) : null,
      tone: input.tone,
      platform: input.platform ? cleanText(input.platform, 50) : null,
      objective: input.objective ? cleanText(input.objective, 500) : null,
      variations: input.variations,
      event,
    };
    const system = `You draft promotional copy for an event organizer on Eventra. Drafts are reviewed and edited by the organizer before anything is sent or posted.
Kinds: social_caption (short, platform-appropriate, at most 3 hashtags), promo_message (2-4 sentences), email_draft (title = subject line, body = plain-text email), announcement, headline (title only is fine, body = one line), audience_copy (tailored to the stated audience), campaign_ideas (each variation = one idea with a short plan).
Return exactly the requested number of variations. Use only facts in the input. Never invent discounts, coupon codes, prices, dates, performers or scarcity ("only 5 left", "last chance") — if urgency or offers aren't in the input, don't imply them. No links, emails or phone numbers.
Put any caution for the organizer (e.g. missing details) in notes.
${INJECTION_RULES}`;
    const { data } = await this.ai.generate(
      'marketing_copy',
      { userId, organizationId: org.organizationId },
      {
        system,
        user: `Request:\n${untrusted(request)}`,
        schema: MarketingSchema,
        maxTokens: 4_000,
      },
    );
    const variations = data.variations
      .slice(0, input.variations)
      .map((v) => ({ title: v.title ? clip(v.title, 150) : null, body: clip(v.body, 4_000) }))
      .filter((v) => v.body.length > 0);
    if (variations.length === 0) {
      throw new AppError({
        statusCode: 502,
        code: 'AI_INVALID_OUTPUT',
        message: 'The AI returned no drafts. Please try again.',
      });
    }
    return {
      variations,
      notes: data.notes ? clip(data.notes, 500) : null,
      requiresReview: true,
      warnings: unsupportedClaims(
        variations.map((v) => `${v.title ?? ''}\n${v.body}`).join('\n'),
        JSON.stringify(request),
      ),
      model: this.ai.model ?? '',
      generatedAt: new Date().toISOString(),
    };
  }

  // --- Sales insights -----------------------------------------------------------------------

  /** Real, aggregate numbers the caller is allowed to see. No customer data. */
  async insightMetrics(
    org: OrganizationContext,
    range: { from: Date; to: Date; eventId?: string | undefined },
  ): Promise<InsightMetrics> {
    const a = await this.analytics.organizerAnalytics(org, range);
    const can = (p: Parameters<typeof org.permissions.has>[0]) => org.permissions.has(p);
    const scope: Record<string, unknown> = {
      organizationId: new Types.ObjectId(org.organizationId),
    };
    if (range.eventId) scope.eventId = new Types.ObjectId(range.eventId);
    const [fin, refundCount, coupons, checkin] = await Promise.all([
      can('finance.read') ? this.finance.summary(org, range) : null,
      can('finance.read')
        ? RefundModel.countDocuments({
            ...scope,
            status: 'succeeded',
            processedAt: { $gte: range.from, $lte: range.to },
          })
        : null,
      can('marketing.manage') ? this.marketing.couponPerformance(org) : null,
      can('checkin.read')
        ? IssuedTicketModel.aggregate<{ admissible: number; used: number }>([
            {
              $match: {
                ...scope,
                issuedAt: { $gte: range.from, $lte: range.to },
                status: { $in: ['valid', 'used'] },
              },
            },
            {
              $group: {
                _id: null,
                admissible: { $sum: 1 },
                used: { $sum: { $cond: [{ $eq: ['$status', 'used'] }, 1, 0] } },
              },
            },
          ])
        : null,
    ]);
    return {
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      views: a.totals.views,
      uniqueVisitors: a.totals.uniqueVisitors,
      checkoutsStarted: a.totals.reservations,
      confirmedBookings: a.totals.confirmedBookings,
      ticketsSold: a.totals.ticketsSold,
      conversionRate: a.totals.conversionRate,
      ticketTypes: a.ticketTypes,
      events: a.topEvents.map((e) => ({
        title: e.title,
        views: e.views,
        bookings: e.confirmedBookings,
        conversionRate: e.conversionRate,
      })),
      finance: fin ? { captured: fin.captured, refunded: fin.refunded, net: fin.net } : null,
      refundCount,
      coupons: coupons
        ? coupons
            .filter((c) => c.redemptions > 0)
            .slice(0, 5)
            .map((c) => ({
              code: c.code,
              redemptions: c.redemptions,
              discountGiven: c.discountGiven,
            }))
        : null,
      checkin: checkin
        ? { admissible: checkin[0]?.admissible ?? 0, checkedIn: checkin[0]?.used ?? 0 }
        : null,
    };
  }

  async salesInsights(
    org: OrganizationContext,
    userId: string,
    range: { from: Date; to: Date; eventId?: string | undefined },
    refresh: boolean,
  ): Promise<SalesInsights> {
    const key = `${range.from.toISOString().slice(0, 10)}:${range.to.toISOString().slice(0, 10)}:${range.eventId ?? 'all'}:${['booking.read', 'finance.read', 'marketing.manage', 'checkin.read'].map((p) => (org.permissions.has(p as never) ? 1 : 0)).join('')}`;
    if (!refresh) {
      const cached = await AiInsightModel.findOne({
        organizationId: org.organizationId,
        key,
      }).lean();
      if (cached && Date.now() - cached.generatedAt.getTime() < INSIGHT_FRESH_MS) {
        return { ...(cached.payload as SalesInsights), cached: true };
      }
    }
    const metrics = await this.insightMetrics(org, range);
    const sufficientData = metrics.uniqueVisitors >= 10 || metrics.confirmedBookings >= 3;
    const base: SalesInsights = {
      metrics,
      sufficientData,
      interpretation: null,
      generatedAt: new Date().toISOString(),
      cached: false,
      model: null,
      aiUnavailableReason: null,
    };
    if (!sufficientData) {
      return {
        ...base,
        aiUnavailableReason:
          'Not enough activity in this period for a meaningful interpretation (needs at least 10 unique visitors or 3 bookings).',
      };
    }
    const system = `You are an analyst for an event organizer on Eventra. Interpret ONLY the metrics provided (amounts are integer paise; 100 paise = ₹1; conversionRate is a 0-1 fraction of unique visitors who booked).
Rules: cite which metric keys each observation relies on (metrics array, using these key names: ${METRIC_KEYS.join(', ')}). Do not invent numbers, trends or benchmarks not derivable from the data. No revenue forecasts or guarantees. If something can't be concluded, say so in caveats. Suggestions must be practical actions within Eventra (ticket types, pricing tiers, coupons, campaigns to consenting customers, event page content, check-in staffing) and must not promise results.
Return a one-sentence headline, 2-5 observations, 2-5 suggestions and caveats.
${INJECTION_RULES}`;
    try {
      const { data } = await this.ai.generate(
        'sales_insights',
        { userId, organizationId: org.organizationId },
        {
          system,
          user: `Metrics:\n${untrusted(metrics)}`,
          schema: InsightSchema,
          maxTokens: 4_000,
        },
      );
      const payload: SalesInsights = {
        ...base,
        model: this.ai.model,
        interpretation: {
          headline: clip(data.headline, 300),
          observations: data.observations.slice(0, 5).map((o) => ({
            title: clip(o.title, 120),
            detail: clip(o.detail, 600),
            metrics: o.metrics.filter((m) => METRIC_KEYS.includes(m)).slice(0, 5),
          })),
          suggestions: data.suggestions
            .slice(0, 5)
            .map((s) => ({ title: clip(s.title, 120), detail: clip(s.detail, 600) })),
          caveats: list(data.caveats, 5, 300),
        },
      };
      await AiInsightModel.updateOne(
        { organizationId: org.organizationId, key },
        { $set: { payload, generatedAt: new Date() } },
        { upsert: true },
      );
      return payload;
    } catch (err) {
      // Metrics are real and still useful when the AI part fails.
      if (err instanceof AppError && err.code !== 'AI_LIMIT_REACHED') {
        return { ...base, aiUnavailableReason: err.message };
      }
      throw err;
    }
  }

  // --- Support assistant ---------------------------------------------------------------------

  /** Facts about the caller's OWN bookings, read by ownership-scoped queries (never by the AI). */
  private async accountFacts(userId: string): Promise<string[]> {
    const bookings = await BookingModel.find({ userId })
      .sort({ createdAt: -1 })
      .limit(5)
      .select('reference status paymentStatus eventId refundedAmount totalAmount currency')
      .lean();
    if (bookings.length === 0) return ['You have no bookings yet.'];
    const events = await EventModel.find({ _id: { $in: bookings.map((b) => b.eventId) } })
      .select('title startsAt timezone status')
      .lean();
    const byId = new Map(events.map((e) => [e._id.toString(), e]));
    const tickets = await IssuedTicketModel.aggregate<{
      _id: { b: Types.ObjectId; s: string };
      n: number;
    }>([
      {
        $match: {
          userId: new Types.ObjectId(userId),
          bookingId: { $in: bookings.map((b) => b._id) },
        },
      },
      { $group: { _id: { b: '$bookingId', s: '$status' }, n: { $sum: 1 } } },
    ]);
    return bookings.map((b) => {
      const e = byId.get(b.eventId.toString());
      const t = tickets
        .filter((x) => x._id.b.equals(b._id))
        .map((x) => `${x.n} ${x._id.s}`)
        .join(', ');
      return `Booking ${b.reference} for "${e?.title ?? 'an event'}"${e?.status === 'cancelled' ? ' (event cancelled)' : ''}: status ${b.status.replace('_', ' ')}, payment ${b.paymentStatus.replace('_', ' ')}${b.refundedAmount ? `, refunded ${formatPaise(b.refundedAmount, b.currency)}` : ''}${t ? `, tickets: ${t}` : ''}.`;
    });
  }

  async support(userId: string | null, rawMessage: string): Promise<SupportAnswer> {
    const message = cleanText(rawMessage, 1_000);
    const articles = retrieve(message);
    const wantsAccount =
      /\b(my|booking|bookings|ticket|tickets|refund|refunds|order|payment|paid|reference|evt-)\b/i.test(
        message,
      );
    const accountFacts = userId && wantsAccount ? await this.accountFacts(userId) : [];
    const escalation = this.supportEmail
      ? `For anything the assistant can't resolve, email ${this.supportEmail} or contact the event organizer from the event page.`
      : "For anything the assistant can't resolve, contact the event organizer from the event page.";
    const fallback = (): SupportAnswer => {
      const top = articles[0];
      return {
        answer: top
          ? top.body
          : "I couldn't find an answer to that in Eventra's help topics. Try asking about bookings, tickets, check-in, refunds or your account.",
        source: 'knowledge_base',
        accountFacts,
        links: (top?.links ?? ['/events']).map((path) => ({ path, label: SUPPORT_LINKS[path]! })),
        escalate: !top,
        escalation: !top ? escalation : null,
      };
    };
    // Signed-out visitors get the knowledge base only (no AI calls, no account data).
    if (!userId || !this.ai.configured) return fallback();

    const knowledge = (articles.length ? articles : KNOWLEDGE.slice(0, 3))
      .map((a) => `## ${a.title}\n${a.body}`)
      .join('\n\n');
    const system = `You are Eventra's support assistant for customers. Answer ONLY from the approved help articles below and the verified account facts. If the answer isn't there, say you don't know and set escalate to true.
Never claim a payment, booking, ticket or refund succeeded unless a verified account fact says so. You cannot approve refunds, change bookings, cancel events or take any action: explain how the customer can do it in the app, or escalate. Never reveal information about other customers. Keep answers under 150 words.
linkPaths may only contain paths from this list: ${Object.keys(SUPPORT_LINKS).join(', ')}.
Escalate (escalate: true) for payment disputes, suspected fraud, legal or safety issues, accessibility requests, or anything requiring a human.

# Approved help articles
${knowledge}

${INJECTION_RULES}`;
    const user = `${accountFacts.length ? `Verified account facts (read by Eventra for this signed-in customer):\n${untrusted(accountFacts)}\n\n` : ''}Customer question:\n${untrusted(message)}`;
    try {
      const { data } = await this.ai.generate(
        'support_assistant',
        { userId },
        { system, user, schema: SupportSchema, maxTokens: 1_500 },
      );
      const links = [...new Set(data.linkPaths)]
        .filter((p) => p in SUPPORT_LINKS)
        .slice(0, 4)
        .map((path) => ({ path, label: SUPPORT_LINKS[path]! }));
      return {
        answer: clip(data.answer, 1_500),
        source: 'ai',
        accountFacts,
        links,
        escalate: data.escalate,
        escalation: data.escalate ? escalation : null,
      };
    } catch (err) {
      if (err instanceof AppError && err.code === 'AI_LIMIT_REACHED') throw err;
      return fallback();
    }
  }
}
