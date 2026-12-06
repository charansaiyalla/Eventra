import type { AdminAiUsage, AiUsageSummary } from '@eventra/shared';
import { Types } from 'mongoose';
import type { Logger } from 'pino';

import type { AiConfig } from '../../config/app.config.js';
import { AppError } from '../../utils/app-error.js';
import { OrganizationModel } from '../organizations/organization.model.js';

import {
  AiProviderError,
  type AiJsonRequest,
  type AiJsonResult,
  type AiProvider,
} from './ai-provider.js';
import { AiUsageModel, type AiFeature } from './ai-usage.model.js';

export interface AiActor {
  userId: string;
  organizationId?: string | null;
}

const HTTP: Record<AiProviderError['code'], { status: number; message: string }> = {
  AI_NOT_CONFIGURED: { status: 503, message: 'AI features are not configured on this server.' },
  AI_TIMEOUT: { status: 504, message: 'The AI assistant took too long. Please try again.' },
  AI_RATE_LIMITED: {
    status: 503,
    message: 'The AI assistant is busy right now. Please try again shortly.',
  },
  AI_UNAVAILABLE: { status: 503, message: 'The AI assistant is unavailable right now.' },
  AI_REFUSED: {
    status: 422,
    message: "The AI assistant couldn't help with this request. Try rephrasing it.",
  },
  AI_INVALID_OUTPUT: {
    status: 502,
    message: 'The AI assistant returned an unusable answer. Please try again.',
  },
};

function startOfUtcDay(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * The single gateway to the AI provider. Enforces per-user and
 * per-organization daily limits, records usage (tokens, estimated cost,
 * outcome — never prompts), and converts provider failures into clear API
 * errors. Callers decide whether a failure is fatal or falls back.
 */
export class AiService {
  constructor(
    private readonly config: AiConfig,
    private readonly provider: AiProvider | null,
    private readonly logger: Logger,
  ) {}

  get configured(): boolean {
    return this.provider !== null;
  }

  get model(): string | null {
    return this.provider?.model ?? null;
  }

  private cost(input: number, output: number): number {
    return Math.round(input * this.config.inputUsdPerMTok + output * this.config.outputUsdPerMTok);
  }

  private async record(
    actor: AiActor,
    feature: AiFeature,
    status: 'success' | 'error' | 'limited' | 'not_configured',
    extra: {
      errorCode?: string;
      inputTokens?: number;
      outputTokens?: number;
      latencyMs?: number;
    } = {},
  ): Promise<void> {
    const input = extra.inputTokens ?? 0;
    const output = extra.outputTokens ?? 0;
    await AiUsageModel.create({
      userId: actor.userId,
      organizationId: actor.organizationId ?? null,
      feature,
      provider: this.provider?.name ?? null,
      model: this.provider?.model ?? null,
      status,
      errorCode: extra.errorCode ?? null,
      inputTokens: input,
      outputTokens: output,
      costMicroUsd: this.cost(input, output),
      latencyMs: extra.latencyMs ?? 0,
    }).catch((err: unknown) => this.logger.warn({ err }, 'failed to record AI usage'));
  }

  async usageToday(actor: AiActor): Promise<AiUsageSummary> {
    const used = await AiUsageModel.countDocuments({
      userId: actor.userId,
      status: { $in: ['success', 'error'] as ('success' | 'error')[] },
      createdAt: { $gte: startOfUtcDay() },
    });
    return { usedToday: used, dailyLimit: this.config.userDailyLimit, configured: this.configured };
  }

  private async assertWithinLimits(actor: AiActor, feature: AiFeature): Promise<void> {
    const since = startOfUtcDay();
    const counted = {
      status: { $in: ['success', 'error'] as ('success' | 'error')[] },
      createdAt: { $gte: since },
    };
    const [userCount, orgCount] = await Promise.all([
      AiUsageModel.countDocuments({ userId: actor.userId, ...counted }),
      actor.organizationId
        ? AiUsageModel.countDocuments({
            organizationId: new Types.ObjectId(actor.organizationId),
            ...counted,
          })
        : Promise.resolve(0),
    ]);
    const over =
      userCount >= this.config.userDailyLimit
        ? `You've used today's ${this.config.userDailyLimit} AI requests.`
        : actor.organizationId && orgCount >= this.config.orgDailyLimit
          ? `Your organization has used today's ${this.config.orgDailyLimit} AI requests.`
          : null;
    if (over) {
      await this.record(actor, feature, 'limited', { errorCode: 'AI_LIMIT_REACHED' });
      throw new AppError({
        statusCode: 429,
        code: 'AI_LIMIT_REACHED',
        message: `${over} The limit resets at midnight UTC.`,
      });
    }
  }

  /** Runs one structured generation. Throws AppError (never a raw provider error). */
  async generate<T>(
    feature: AiFeature,
    actor: AiActor,
    request: AiJsonRequest<T>,
  ): Promise<AiJsonResult<T>> {
    if (!this.provider) {
      await this.record(actor, feature, 'not_configured', { errorCode: 'AI_NOT_CONFIGURED' });
      throw new AppError({
        statusCode: 503,
        code: 'AI_NOT_CONFIGURED',
        message: HTTP.AI_NOT_CONFIGURED.message,
      });
    }
    await this.assertWithinLimits(actor, feature);
    const started = Date.now();
    try {
      const result = await this.provider.generateJson(request);
      await this.record(actor, feature, 'success', {
        ...result.usage,
        latencyMs: Date.now() - started,
      });
      return result;
    } catch (err) {
      const code = err instanceof AiProviderError ? err.code : 'AI_UNAVAILABLE';
      const usage = (err as { usage?: { inputTokens: number; outputTokens: number } }).usage;
      await this.record(actor, feature, 'error', {
        errorCode: code,
        ...usage,
        latencyMs: Date.now() - started,
      });
      this.logger.warn({ feature, code }, 'AI request failed');
      throw new AppError({ statusCode: HTTP[code].status, code, message: HTTP[code].message });
    }
  }

  /** Platform-wide usage for super admins: requests, tokens, estimated cost, top organizations. */
  async adminUsage(from: Date, to: Date): Promise<AdminAiUsage> {
    const match = { createdAt: { $gte: from, $lte: to } };
    const sum = { requests: { $sum: 1 }, costMicroUsd: { $sum: '$costMicroUsd' } };
    const [totals, byFeature, byModel, byStatus, byOrg] = await Promise.all([
      AiUsageModel.aggregate<{
        requests: number;
        succeeded: number;
        failed: number;
        inputTokens: number;
        outputTokens: number;
        costMicroUsd: number;
      }>([
        { $match: match },
        {
          $group: {
            _id: null,
            requests: { $sum: 1 },
            succeeded: { $sum: { $cond: [{ $eq: ['$status', 'success'] }, 1, 0] } },
            failed: { $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] } },
            inputTokens: { $sum: '$inputTokens' },
            outputTokens: { $sum: '$outputTokens' },
            costMicroUsd: { $sum: '$costMicroUsd' },
          },
        },
      ]),
      AiUsageModel.aggregate<{ _id: string; requests: number; costMicroUsd: number }>([
        { $match: match },
        { $group: { _id: '$feature', ...sum } },
        { $sort: { requests: -1 } },
      ]),
      AiUsageModel.aggregate<{ _id: string | null; requests: number; costMicroUsd: number }>([
        { $match: match },
        { $group: { _id: '$model', ...sum } },
        { $sort: { requests: -1 } },
      ]),
      AiUsageModel.aggregate<{ _id: string; requests: number }>([
        { $match: match },
        { $group: { _id: '$status', requests: { $sum: 1 } } },
      ]),
      AiUsageModel.aggregate<{ _id: Types.ObjectId; requests: number; costMicroUsd: number }>([
        { $match: { ...match, organizationId: { $ne: null } } },
        { $group: { _id: '$organizationId', ...sum } },
        { $sort: { requests: -1 } },
        { $limit: 10 },
      ]),
    ]);
    const orgs = await OrganizationModel.find({ _id: { $in: byOrg.map((o) => o._id) } })
      .select('name')
      .lean();
    const name = new Map(orgs.map((o) => [o._id.toString(), o.name]));
    const t = totals[0];
    return {
      range: { from: from.toISOString(), to: to.toISOString() },
      totals: {
        requests: t?.requests ?? 0,
        succeeded: t?.succeeded ?? 0,
        failed: t?.failed ?? 0,
        inputTokens: t?.inputTokens ?? 0,
        outputTokens: t?.outputTokens ?? 0,
        costMicroUsd: t?.costMicroUsd ?? 0,
      },
      byFeature: byFeature.map((f) => ({
        feature: f._id,
        requests: f.requests,
        costMicroUsd: f.costMicroUsd,
      })),
      byModel: byModel.map((m) => ({
        model: m._id ?? 'none',
        requests: m.requests,
        costMicroUsd: m.costMicroUsd,
      })),
      byStatus: byStatus.map((s) => ({ status: s._id, requests: s.requests })),
      topOrganizations: byOrg.map((o) => ({
        organizationId: o._id.toString(),
        name: name.get(o._id.toString()) ?? '',
        requests: o.requests,
        costMicroUsd: o.costMicroUsd,
      })),
      configured: this.configured,
      model: this.model,
    };
  }
}
