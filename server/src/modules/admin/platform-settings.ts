import {
  EVENT_MODERATION_POLICIES,
  FEATURE_FLAGS,
  REVIEW_MODERATION_POLICIES,
  type FeatureFlag,
  type PlatformSettings,
  type PlatformStatus,
} from '@eventra/shared';
import type { RequestHandler } from 'express';
import mongoose, { model, Schema } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';
import { AppError } from '../../utils/app-error.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';

/** A single document (`key: 'platform'`) holding platform-wide switches. */
const settingsSchema = new Schema(
  {
    key: { type: String, required: true, default: 'platform' },
    maintenanceMode: { type: Boolean, default: false },
    maintenanceMessage: { type: String, default: null, maxlength: 300 },
    registrationOpen: { type: Boolean, default: true },
    eventModeration: { type: String, enum: EVENT_MODERATION_POLICIES, default: 'none' },
    reviewModeration: { type: String, enum: REVIEW_MODERATION_POLICIES, default: 'pre' },
    features: {
      type: new Schema(
        Object.fromEntries(FEATURE_FLAGS.map((f) => [f, { type: Boolean, default: true }])),
        { _id: false },
      ),
      default: () => ({}),
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { ...baseSchemaOptions, collection: 'platform_settings' },
);
settingsSchema.index({ key: 1 }, { unique: true, name: 'key_unique' });

export const PlatformSettingsModel = model('PlatformSettings', settingsSchema);

const DEFAULTS: PlatformSettings = {
  maintenanceMode: false,
  maintenanceMessage: null,
  registrationOpen: true,
  eventModeration: 'none',
  reviewModeration: 'pre',
  features: { reviews: true, campaigns: true, analyticsTracking: true },
  updatedAt: null,
};

const CACHE_MS = 5_000;

export type SettingsPatch = Partial<Omit<PlatformSettings, 'features' | 'updatedAt'>> & {
  features?: Partial<Record<FeatureFlag, boolean>>;
};

/**
 * Platform settings with a short in-process cache (5 s): every API instance
 * picks up changes within seconds without a database read per request.
 */
export class PlatformSettingsService {
  private cached: { value: PlatformSettings; at: number } | null = null;

  constructor(private readonly audit: AuditService) {}

  async get(): Promise<PlatformSettings> {
    if (this.cached && Date.now() - this.cached.at < CACHE_MS) return this.cached.value;
    const doc = await PlatformSettingsModel.findOne({ key: 'platform' }).lean();
    const value: PlatformSettings = doc
      ? {
          maintenanceMode: doc.maintenanceMode,
          maintenanceMessage: doc.maintenanceMessage ?? null,
          registrationOpen: doc.registrationOpen,
          eventModeration: doc.eventModeration,
          reviewModeration: doc.reviewModeration,
          features: {
            ...DEFAULTS.features,
            ...(doc.features as Partial<Record<FeatureFlag, boolean>>),
          },
          updatedAt: (doc as unknown as { updatedAt?: Date }).updatedAt?.toISOString() ?? null,
        }
      : DEFAULTS;
    this.cached = { value, at: Date.now() };
    return value;
  }

  async status(): Promise<PlatformStatus> {
    const s = await this.get();
    return {
      maintenanceMode: s.maintenanceMode,
      maintenanceMessage: s.maintenanceMessage,
      registrationOpen: s.registrationOpen,
      features: s.features,
    };
  }

  async feature(flag: FeatureFlag): Promise<boolean> {
    return (await this.get()).features[flag];
  }

  /** Throws 403 FEATURE_DISABLED when a super admin switched the feature off. */
  async assertFeature(flag: FeatureFlag, label: string): Promise<void> {
    if (!(await this.feature(flag))) {
      throw new AppError({
        statusCode: 403,
        code: 'FEATURE_DISABLED',
        message: `${label} is temporarily unavailable`,
      });
    }
  }

  async update(
    actorId: string,
    patch: SettingsPatch,
    context: RequestContext,
  ): Promise<PlatformSettings> {
    const before = await this.get();
    const set: Record<string, unknown> = { updatedBy: actorId };
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'features' && v) {
        for (const [flag, on] of Object.entries(v as Record<string, boolean>))
          set[`features.${flag}`] = on;
      } else if (v !== undefined) {
        set[k] = v;
      }
    }
    await PlatformSettingsModel.updateOne(
      { key: 'platform' },
      { $set: set, $setOnInsert: { key: 'platform' } },
      { upsert: true },
    );
    this.cached = null;
    const after = await this.get();
    const changed = (Object.keys(after) as (keyof PlatformSettings)[]).filter(
      (k) => k !== 'updatedAt' && JSON.stringify(after[k]) !== JSON.stringify(before[k]),
    );
    await this.audit.record({
      action: 'platform.settings_updated',
      actorUserId: actorId,
      target: { type: 'platform', id: 'settings' },
      metadata: {
        changed,
        before: Object.fromEntries(changed.map((k) => [k, before[k]])),
        after: Object.fromEntries(changed.map((k) => [k, after[k]])),
      },
      context,
    });
    return after;
  }

  /** Test helper and settings writes: drop the cache. */
  invalidate(): void {
    this.cached = null;
  }
}

/**
 * Maintenance mode: while on, every state-changing request is refused with
 * 503, except sign-in/refresh (so admins can get in), health checks and the
 * super-admin API. Reads keep working so customers can still see their tickets.
 */
export function createMaintenanceGuard(
  settings: PlatformSettingsService,
  apiPrefix: string,
): RequestHandler {
  const allowed = [
    `${apiPrefix}/auth/`,
    `${apiPrefix}/admin/`,
    `${apiPrefix}/health`,
    `${apiPrefix}/platform/`,
  ];
  return (req, _res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    if (allowed.some((p) => req.originalUrl.startsWith(p))) return next();
    // Payment webhooks must still land, or captured payments would be lost.
    if (req.originalUrl.startsWith(`${apiPrefix}/payments/webhooks/`)) return next();
    // No database connection: nothing to read the flag from (and the request
    // will fail on its own); never block or hang here.
    if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return next();
    settings
      .get()
      .then((s) => {
        if (!s.maintenanceMode) return next();
        next(
          new AppError({
            statusCode: 503,
            code: 'MAINTENANCE_MODE',
            message:
              s.maintenanceMessage ?? 'Eventra is undergoing maintenance. Please try again soon.',
          }),
        );
      })
      .catch(next);
  };
}
