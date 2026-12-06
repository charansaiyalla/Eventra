import {
  ENTITLED_SUBSCRIPTION_STATUSES,
  PLAN_LIMIT_KEYS,
  SUBSCRIPTION_STATUSES,
  type Entitlements,
  type Plan,
  type PlanInput,
  type PlanLimitKey,
  type Subscription,
  type SubscriptionStatus,
} from '@eventra/shared';
import { model, Schema, Types, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';
import { AppError } from '../../utils/app-error.js';
import { isDuplicateKey, toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import { EventModel } from '../events/event.model.js';
import { CampaignModel } from '../marketing/marketing.model.js';
import { InvitationModel } from '../organizations/invitation.model.js';
import { MembershipModel } from '../organizations/membership.model.js';

const limitField = { type: Number, default: null, min: 0 };

/** A plan's limits are enforced by the backend; `null` = unlimited. */
const planSchema = new Schema(
  {
    key: { type: String, required: true, match: /^[a-z0-9_-]{2,30}$/ },
    name: { type: String, required: true, maxlength: 60 },
    description: { type: String, default: null, maxlength: 300 },
    monthlyPrice: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    limits: {
      type: new Schema(Object.fromEntries(PLAN_LIMIT_KEYS.map((k) => [k, limitField])), {
        _id: false,
      }),
      default: () => ({}),
    },
    isDefault: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  { ...baseSchemaOptions, collection: 'plans' },
);
planSchema.index({ key: 1 }, { unique: true, name: 'key_unique' });
planSchema.index(
  { isDefault: 1 },
  { unique: true, name: 'one_default', partialFilterExpression: { isDefault: true } },
);
export const PlanModel = model('Plan', planSchema);
type LeanPlan = InferSchemaType<typeof planSchema> & { _id: Types.ObjectId };

/**
 * One subscription per organization. There is NO recurring billing: status
 * and dates are set by super admins; the expiry sweep only moves ended trials
 * to `expired` and ended periods to `past_due`.
 */
const subscriptionSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    planId: { type: Schema.Types.ObjectId, ref: 'Plan', required: true },
    status: { type: String, enum: SUBSCRIPTION_STATUSES, required: true },
    trialEndsAt: { type: Date, default: null },
    currentPeriodEnd: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    note: { type: String, default: null, maxlength: 300 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { ...baseSchemaOptions, collection: 'subscriptions' },
);
subscriptionSchema.index({ organizationId: 1 }, { unique: true, name: 'organization_unique' });
subscriptionSchema.index({ status: 1, trialEndsAt: 1, currentPeriodEnd: 1 }, { name: 'expiry' });
export const SubscriptionModel = model('Subscription', subscriptionSchema);
type LeanSubscription = InferSchemaType<typeof subscriptionSchema> & {
  _id: Types.ObjectId;
  updatedAt: Date;
};

/** Seeded default plan, so limits always resolve (unlimited until edited). */
const DEFAULT_PLAN = {
  key: 'free',
  name: 'Free',
  description: 'Default plan for every organization.',
  monthlyPrice: 0,
  limits: { maxPublishedEvents: null, maxTeamMembers: null, maxCampaignsPerMonth: null },
  isDefault: true,
};

const MONTH_MS = 30 * 86_400_000;

export class PlanLimitError extends AppError {
  constructor(key: PlanLimitKey, limit: number, planName: string) {
    const what: Record<PlanLimitKey, string> = {
      maxPublishedEvents: 'live events',
      maxTeamMembers: 'team members',
      maxCampaignsPerMonth: 'campaigns per month',
    };
    super({
      statusCode: 403,
      code: 'PLAN_LIMIT_REACHED',
      message: `Your ${planName} plan allows ${limit} ${what[key]}. Contact Eventra to upgrade.`,
      details: { limit: key, max: limit },
    });
  }
}

export class PlansService {
  constructor(private readonly audit: AuditService) {}

  async ensureDefaultPlan(): Promise<void> {
    await PlanModel.updateOne(
      { isDefault: true },
      { $setOnInsert: DEFAULT_PLAN },
      { upsert: true },
    ).catch((err: unknown) => {
      if (!isDuplicateKey(err)) throw err;
    });
  }

  private async defaultPlan(): Promise<LeanPlan> {
    await this.ensureDefaultPlan();
    return (await PlanModel.findOne({ isDefault: true }).lean()) as LeanPlan;
  }

  private limits(plan: LeanPlan): Record<PlanLimitKey, number | null> {
    const raw = (plan.limits ?? {}) as Record<string, number | null | undefined>;
    return Object.fromEntries(PLAN_LIMIT_KEYS.map((k) => [k, raw[k] ?? null])) as Record<
      PlanLimitKey,
      number | null
    >;
  }

  private async planDto(plan: LeanPlan): Promise<Plan> {
    return {
      id: plan._id.toString(),
      key: plan.key,
      name: plan.name,
      description: plan.description ?? null,
      monthlyPrice: plan.monthlyPrice,
      limits: this.limits(plan),
      isDefault: plan.isDefault,
      isActive: plan.isActive,
      subscribers: await SubscriptionModel.countDocuments({
        planId: plan._id,
        status: { $in: ENTITLED_SUBSCRIPTION_STATUSES },
      }),
    };
  }

  async listPlans(): Promise<Plan[]> {
    await this.ensureDefaultPlan();
    const plans = await PlanModel.find().sort({ isDefault: -1, monthlyPrice: 1 }).lean();
    return Promise.all(plans.map((p) => this.planDto(p as LeanPlan)));
  }

  async createPlan(actorId: string, input: PlanInput, context: RequestContext): Promise<Plan> {
    try {
      const plan = await PlanModel.create({ ...input, isDefault: false });
      await this.audit.record({
        action: 'plan.created',
        actorUserId: actorId,
        target: { type: 'plan', id: plan._id.toString() },
        metadata: { key: input.key, limits: input.limits },
        context,
      });
      return this.planDto(plan.toObject());
    } catch (err) {
      if (isDuplicateKey(err, 'key_unique'))
        throw AppError.conflict('A plan with this key exists', 'PLAN_KEY_TAKEN');
      throw err;
    }
  }

  async updatePlan(
    actorId: string,
    id: string,
    input: PlanInput,
    context: RequestContext,
  ): Promise<Plan> {
    const plan = await PlanModel.findByIdAndUpdate(
      toObjectId(id, () => AppError.notFound('Plan not found', 'PLAN_NOT_FOUND')),
      {
        $set: {
          name: input.name,
          description: input.description ?? null,
          monthlyPrice: input.monthlyPrice,
          limits: input.limits,
          ...(input.isActive !== undefined && { isActive: input.isActive }),
        },
      },
      { returnDocument: 'after' },
    ).lean();
    if (!plan) throw AppError.notFound('Plan not found', 'PLAN_NOT_FOUND');
    await this.audit.record({
      action: 'plan.updated',
      actorUserId: actorId,
      target: { type: 'plan', id },
      metadata: { limits: input.limits, isActive: input.isActive },
      context,
    });
    return this.planDto(plan);
  }

  private async subscriptionDto(sub: LeanSubscription): Promise<Subscription> {
    const plan = (await PlanModel.findById(sub.planId).lean()) as LeanPlan | null;
    return {
      id: sub._id.toString(),
      organizationId: sub.organizationId.toString(),
      plan: {
        id: sub.planId.toString(),
        key: plan?.key ?? 'unknown',
        name: plan?.name ?? 'Unknown',
      },
      status: sub.status,
      trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
      currentPeriodEnd: sub.currentPeriodEnd?.toISOString() ?? null,
      cancelledAt: sub.cancelledAt?.toISOString() ?? null,
      note: sub.note ?? null,
      updatedAt: sub.updatedAt.toISOString(),
    };
  }

  async subscriptionFor(organizationId: string): Promise<Subscription | null> {
    const sub = await SubscriptionModel.findOne({ organizationId }).lean();
    return sub ? this.subscriptionDto(sub) : null;
  }

  /** Super admin assigns a plan/status manually (no payment is taken). */
  async setSubscription(
    actorId: string,
    organizationId: string,
    input: {
      planId: string;
      status: SubscriptionStatus;
      trialEndsAt?: Date | null;
      currentPeriodEnd?: Date | null;
      note?: string | null;
    },
    context: RequestContext,
  ): Promise<Subscription> {
    const plan = await PlanModel.findOne({
      _id: toObjectId(input.planId, () => AppError.notFound('Plan not found', 'PLAN_NOT_FOUND')),
      isActive: true,
    }).lean();
    if (!plan) throw AppError.notFound('Plan not found', 'PLAN_NOT_FOUND');
    if (input.status === 'trial' && !input.trialEndsAt) {
      throw AppError.badRequest('A trial needs an end date', 'TRIAL_END_REQUIRED');
    }
    const before = await SubscriptionModel.findOne({ organizationId }).lean();
    const sub = await SubscriptionModel.findOneAndUpdate(
      { organizationId },
      {
        $set: {
          planId: plan._id,
          status: input.status,
          trialEndsAt: input.trialEndsAt ?? null,
          currentPeriodEnd: input.currentPeriodEnd ?? null,
          cancelledAt: input.status === 'cancelled' ? new Date() : null,
          note: input.note ?? null,
          updatedBy: new Types.ObjectId(actorId),
        },
        $setOnInsert: { organizationId: new Types.ObjectId(organizationId) },
      },
      { upsert: true, returnDocument: 'after' },
    ).lean();
    await this.audit.record({
      action: 'subscription.updated',
      actorUserId: actorId,
      organizationId,
      target: { type: 'subscription', id: sub._id.toString() },
      metadata: {
        plan: plan.key,
        status: input.status,
        previousStatus: before?.status ?? null,
      },
      context,
    });
    return this.subscriptionDto(sub);
  }

  /** The plan whose limits apply now (entitled subscription, else the default plan). */
  private async effectivePlan(organizationId: string | Types.ObjectId) {
    const sub = await SubscriptionModel.findOne({ organizationId }).lean();
    if (sub && ENTITLED_SUBSCRIPTION_STATUSES.includes(sub.status)) {
      const plan = (await PlanModel.findById(sub.planId).lean()) as LeanPlan | null;
      if (plan) return { plan, status: sub.status };
    }
    return { plan: await this.defaultPlan(), status: sub?.status ?? null };
  }

  async usage(organizationId: string | Types.ObjectId): Promise<Record<PlanLimitKey, number>> {
    const [events, members, invites, campaigns] = await Promise.all([
      EventModel.countDocuments({ organizationId, status: 'published' }),
      MembershipModel.countDocuments({ organizationId, status: { $in: ['active', 'suspended'] } }),
      InvitationModel.countDocuments({ organizationId, status: 'pending' }),
      CampaignModel.countDocuments({
        organizationId,
        sentAt: { $gte: new Date(Date.now() - MONTH_MS) },
      }),
    ]);
    return {
      maxPublishedEvents: events,
      maxTeamMembers: members + invites,
      maxCampaignsPerMonth: campaigns,
    };
  }

  async entitlements(organizationId: string): Promise<Entitlements> {
    const [{ plan, status }, usage] = await Promise.all([
      this.effectivePlan(organizationId),
      this.usage(organizationId),
    ]);
    return { plan: { key: plan.key, name: plan.name }, status, limits: this.limits(plan), usage };
  }

  /** Throws PLAN_LIMIT_REACHED if one more `key` would exceed the plan. */
  async assertWithinLimit(
    organizationId: string | Types.ObjectId,
    key: PlanLimitKey,
  ): Promise<void> {
    const { plan } = await this.effectivePlan(organizationId);
    const limit = this.limits(plan)[key];
    if (limit === null) return;
    const usage = (await this.usage(organizationId))[key];
    if (usage >= limit) throw new PlanLimitError(key, limit, plan.name);
  }

  /** Same check, as a readiness issue message (null when allowed). */
  async limitIssue(organizationId: Types.ObjectId, key: PlanLimitKey): Promise<string | null> {
    try {
      await this.assertWithinLimit(organizationId, key);
      return null;
    } catch (err) {
      if (err instanceof PlanLimitError) return err.message;
      throw err;
    }
  }

  /** Ended trials expire; ended paid periods become past_due (never charged automatically). */
  async sweep(now = new Date()): Promise<{ expired: number; pastDue: number }> {
    const expired = await SubscriptionModel.updateMany(
      { status: 'trial', trialEndsAt: { $lte: now } },
      { $set: { status: 'expired' } },
    );
    const pastDue = await SubscriptionModel.updateMany(
      { status: 'active', currentPeriodEnd: { $ne: null, $lte: now } },
      { $set: { status: 'past_due' } },
    );
    if (expired.modifiedCount + pastDue.modifiedCount > 0) {
      await this.audit.record({
        action: 'subscription.sweep',
        target: { type: 'platform', id: 'subscriptions' },
        metadata: { expired: expired.modifiedCount, pastDue: pastDue.modifiedCount },
      });
    }
    return { expired: expired.modifiedCount, pastDue: pastDue.modifiedCount };
  }
}
