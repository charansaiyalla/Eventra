import type {
  AppNotification,
  NotificationPreferences,
  NotificationType,
  PaginatedResult,
} from '@eventra/shared';
import { Types } from 'mongoose';

import { AppError } from '../../utils/app-error.js';
import { isDuplicateKey, paginationMeta, toObjectId } from '../../utils/mongo.js';
import type { AuditService } from '../audit/audit.service.js';

import {
  NotificationModel,
  NotificationPreferenceModel,
  type LeanNotification,
} from './notification.model.js';

const notFound = () => AppError.notFound('Notification not found', 'NOTIFICATION_NOT_FOUND');

/** Types a user can switch off in-app; transactional ones always arrive. */
const OPTIONAL_IN_APP: Partial<Record<NotificationType, 'inAppReviews'>> = {
  review_published: 'inAppReviews',
  review_rejected: 'inAppReviews',
};

export interface NewNotification {
  userId: Types.ObjectId | string;
  type: NotificationType;
  title: string;
  body: string;
  link?: string | null;
  dedupeKey: string;
}

/**
 * In-app notifications and delivery preferences. Notifications are created by
 * outbox handlers (after the state change committed) and deduplicated by key,
 * so a retried delivery never shows the same notice twice.
 */
export class NotificationsService {
  constructor(private readonly audit: AuditService) {}

  async createOnce(input: NewNotification): Promise<void> {
    const optional = OPTIONAL_IN_APP[input.type];
    if (optional) {
      const prefs = await NotificationPreferenceModel.findOne({ userId: input.userId })
        .select(optional)
        .lean();
      if (prefs?.[optional] === false) return;
    }
    try {
      await NotificationModel.create({
        userId: input.userId,
        type: input.type,
        title: input.title.slice(0, 140),
        body: input.body.slice(0, 500),
        link: input.link ?? null,
        dedupeKey: input.dedupeKey,
      });
    } catch (err) {
      if (isDuplicateKey(err, 'dedupe_unique')) return;
      throw err;
    }
  }

  private dto(n: LeanNotification): AppNotification {
    return {
      id: n._id.toString(),
      type: n.type,
      title: n.title,
      body: n.body,
      link: n.link ?? null,
      read: n.readAt !== null,
      createdAt: n.createdAt.toISOString(),
    };
  }

  async list(
    userId: string,
    unreadOnly: boolean,
    page: number,
    limit: number,
  ): Promise<PaginatedResult<AppNotification>> {
    const filter: Record<string, unknown> = { userId: new Types.ObjectId(userId) };
    if (unreadOnly) filter.readAt = null;
    const [docs, total] = await Promise.all([
      NotificationModel.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      NotificationModel.countDocuments(filter),
    ]);
    return {
      items: docs.map((d) => this.dto(d as LeanNotification)),
      pagination: paginationMeta(page, limit, total),
    };
  }

  unreadCount(userId: string): Promise<number> {
    return NotificationModel.countDocuments({ userId, readAt: null });
  }

  async markRead(userId: string, id: string): Promise<AppNotification> {
    const oid = toObjectId(id, notFound);
    await NotificationModel.updateOne(
      { _id: oid, userId, readAt: null },
      { $set: { readAt: new Date() } },
    );
    const doc = await NotificationModel.findOne({ _id: oid, userId }).lean();
    if (!doc) throw notFound();
    return this.dto(doc);
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const res = await NotificationModel.updateMany(
      { userId, readAt: null },
      { $set: { readAt: new Date() } },
    );
    return { updated: res.modifiedCount };
  }

  async preferences(userId: string): Promise<NotificationPreferences> {
    const doc = await NotificationPreferenceModel.findOne({ userId }).lean();
    return {
      email: { marketing: doc?.emailMarketing ?? false, reviews: doc?.emailReviews ?? true },
      inApp: { reviews: doc?.inAppReviews ?? true },
      marketingConsentAt: doc?.marketingConsentAt?.toISOString() ?? null,
    };
  }

  async updatePreferences(
    userId: string,
    input: { email?: { marketing?: boolean; reviews?: boolean }; inApp?: { reviews?: boolean } },
    context: { ipAddress: string | null; requestId: string },
  ): Promise<NotificationPreferences> {
    const before = await this.preferences(userId);
    const set: Record<string, unknown> = {};
    let consentChanged = false;
    if (input.email?.marketing !== undefined) {
      set.emailMarketing = input.email.marketing;
      // Consent is timestamped when given and cleared when withdrawn.
      if (input.email.marketing !== before.email.marketing) {
        consentChanged = true;
        set.marketingConsentAt = input.email.marketing ? new Date() : null;
      }
    }
    if (input.email?.reviews !== undefined) set.emailReviews = input.email.reviews;
    if (input.inApp?.reviews !== undefined) set.inAppReviews = input.inApp.reviews;
    await NotificationPreferenceModel.updateOne(
      { userId },
      { $set: set, $setOnInsert: { userId } },
      { upsert: true },
    );
    if (consentChanged) {
      await this.audit.record({
        action: input.email?.marketing ? 'marketing.consent_given' : 'marketing.consent_withdrawn',
        actorUserId: userId,
        target: { type: 'user', id: userId },
        context,
      });
    }
    return this.preferences(userId);
  }

  /** The subset of `candidates` who gave marketing consent. */
  async marketingConsenting(candidates: Types.ObjectId[]): Promise<Set<string>> {
    const docs = await NotificationPreferenceModel.find({
      userId: { $in: candidates },
      emailMarketing: true,
    })
      .select('userId')
      .lean();
    return new Set(docs.map((d) => d.userId.toString()));
  }
}
