import {
  EVENT_REPORT_REASONS,
  type AdminAuditEntry,
  type AdminEventDetail,
  type AdminEventRow,
  type EventModerationAction,
  type EventReportReason,
  type EventReviewStatus,
  type PaginatedResult,
} from '@eventra/shared';
import { model, Schema, Types } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';
import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { escapeRegex, isDuplicateKey, paginationMeta, toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import { AuditLogModel } from '../audit/audit-log.model.js';
import type { AuditService } from '../audit/audit.service.js';
import { EventModel } from '../events/event.model.js';
import type { EventsService } from '../events/events.service.js';
import { OrganizationModel } from '../organizations/organization.model.js';
import { UserModel } from '../users/user.model.js';

import type { PlansService } from './plans.js';
import type { PlatformSettingsService } from './platform-settings.js';

const eventNotFound = () => AppError.notFound('Event not found', 'EVENT_NOT_FOUND');

/** A user's report about a public event (one per user per event). */
const eventReportSchema = new Schema(
  {
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, enum: EVENT_REPORT_REASONS, required: true },
    details: { type: String, default: null, maxlength: 1000 },
    resolvedAt: { type: Date, default: null },
  },
  { ...baseSchemaOptions, collection: 'event_reports' },
);
eventReportSchema.index({ eventId: 1, userId: 1 }, { unique: true, name: 'event_user_unique' });
eventReportSchema.index({ resolvedAt: 1, createdAt: -1 }, { name: 'open_reports' });
export const EventReportModel = model('EventReport', eventReportSchema);

/** Shared by the admin service: audit rows → DTOs with actor names. */
export async function auditDtos(
  rows: {
    _id: Types.ObjectId;
    action: string;
    actorUserId?: Types.ObjectId | null;
    organizationId?: Types.ObjectId | null;
    targetType?: string | null;
    targetId?: string | null;
    metadata?: unknown;
    ipAddress?: string | null;
    requestId?: string | null;
    createdAt?: Date;
  }[],
): Promise<AdminAuditEntry[]> {
  const ids = [...new Set(rows.map((r) => r.actorUserId?.toString()).filter(Boolean))];
  const users = await UserModel.find({ _id: { $in: ids } })
    .select('name email')
    .lean();
  const byId = new Map(users.map((u) => [u._id.toString(), u]));
  return rows.map((r) => {
    const actor = r.actorUserId ? byId.get(r.actorUserId.toString()) : undefined;
    return {
      id: r._id.toString(),
      action: r.action,
      actor: actor ? { id: actor._id.toString(), name: actor.name, email: actor.email } : null,
      organizationId: r.organizationId?.toString() ?? null,
      target: r.targetType && r.targetId ? { type: r.targetType, id: r.targetId } : null,
      metadata: (r.metadata as Record<string, unknown> | undefined) ?? {},
      ipAddress: r.ipAddress ?? null,
      requestId: r.requestId ?? null,
      createdAt: (r.createdAt ?? new Date(0)).toISOString(),
    };
  });
}

/**
 * Platform event moderation. With the `pre_publish` policy an event needs a
 * super admin's approval before it can be published (enforced as a publish
 * check, so the normal publish flow and its readiness report show it).
 * Suspension hides an event from every public surface and stops sales without
 * touching its bookings.
 */
export class EventModerationService {
  constructor(
    private readonly settings: PlatformSettingsService,
    private readonly plans: PlansService,
    private readonly audit: AuditService,
    events: EventsService,
  ) {
    events.registerPublishCheck(async (event) => {
      const issues: { field: string; message: string }[] = [];
      const { eventModeration } = await this.settings.get();
      if (eventModeration === 'pre_publish' && event.moderation?.reviewStatus !== 'approved') {
        issues.push({
          field: 'moderation',
          message:
            event.moderation?.reviewStatus === 'pending'
              ? 'Waiting for Eventra to review this event.'
              : event.moderation?.reviewStatus === 'changes_requested'
                ? `Eventra asked for changes: ${event.moderation.reviewNote ?? ''} Update the event and submit it again.`
                : event.moderation?.reviewStatus === 'rejected'
                  ? 'Eventra rejected this event.'
                  : 'Submit this event for review before publishing.',
        });
      }
      if (event.moderation?.suspendedAt) {
        issues.push({ field: 'moderation', message: 'This event was suspended by Eventra.' });
      }
      if (event.status !== 'published') {
        const limit = await this.plans.limitIssue(event.organizationId, 'maxPublishedEvents');
        if (limit) issues.push({ field: 'plan', message: limit });
      }
      return issues;
    });
  }

  /** Organizer: ask for review (pre_publish policy). */
  async submitForReview(
    org: OrganizationContext,
    actorId: string,
    eventId: string,
    context: RequestContext,
  ) {
    const updated = await EventModel.findOneAndUpdate(
      {
        _id: toObjectId(eventId, eventNotFound),
        organizationId: org.organizationId,
        status: 'draft',
        'moderation.reviewStatus': { $in: ['not_required', 'changes_requested', 'rejected'] },
      },
      { $set: { 'moderation.reviewStatus': 'pending', 'moderation.submittedAt': new Date() } },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) {
      if (!(await EventModel.exists({ _id: eventId, organizationId: org.organizationId })))
        throw eventNotFound();
      throw AppError.conflict(
        'This event is already under review or approved',
        'EVENT_REVIEW_NOT_ALLOWED',
      );
    }
    await this.audit.record({
      action: 'event.review_submitted',
      actorUserId: actorId,
      organizationId: org.organizationId,
      target: { type: 'event', id: eventId },
      context,
    });
    return { reviewStatus: updated.moderation?.reviewStatus };
  }

  /** Signed-in users report public events. Idempotent per user. */
  async report(userId: string, slug: string, reason: EventReportReason, details: string | null) {
    const event = await EventModel.findOne({ slug, status: { $in: ['published', 'cancelled'] } })
      .select('_id')
      .lean();
    if (!event) throw eventNotFound();
    try {
      await EventReportModel.create({ eventId: event._id, userId, reason, details });
      await EventModel.updateOne({ _id: event._id }, { $inc: { 'moderation.reportCount': 1 } });
    } catch (err) {
      if (!isDuplicateKey(err, 'event_user_unique')) throw err;
    }
  }

  async list(query: {
    q?: string | undefined;
    status?: string | undefined;
    reviewStatus?: EventReviewStatus | undefined;
    reported?: boolean | undefined;
    suspended?: boolean | undefined;
    page: number;
    limit: number;
  }): Promise<PaginatedResult<AdminEventRow>> {
    const filter: Record<string, unknown> = {};
    if (query.q) filter.title = new RegExp(escapeRegex(query.q.trim()), 'i');
    if (query.status) filter.status = query.status;
    if (query.reviewStatus) filter['moderation.reviewStatus'] = query.reviewStatus;
    if (query.reported) filter['moderation.reportCount'] = { $gt: 0 };
    if (query.suspended) filter['moderation.suspendedAt'] = { $ne: null };
    const [docs, total] = await Promise.all([
      EventModel.find(filter)
        .select('title slug status organizationId startsAt moderation stats createdAt')
        .sort({ 'moderation.reportCount': -1, createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      EventModel.countDocuments(filter),
    ]);
    const orgs = await OrganizationModel.find({ _id: { $in: docs.map((d) => d.organizationId) } })
      .select('name')
      .lean();
    const orgName = new Map(orgs.map((o) => [o._id.toString(), o.name]));
    return {
      items: docs.map((d) => this.row(d, orgName.get(d.organizationId.toString()) ?? '')),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }

  private row(
    d: {
      _id: Types.ObjectId;
      title: string;
      slug: string;
      status: AdminEventRow['status'];
      organizationId: Types.ObjectId;
      startsAt?: Date | null;
      moderation?: {
        reviewStatus?: string | null;
        suspendedAt?: Date | null;
        reportCount?: number | null;
      } | null;
      stats?: { ticketsSold?: number | null } | null;
      createdAt?: Date;
    },
    organizationName: string,
  ): AdminEventRow {
    return {
      id: d._id.toString(),
      title: d.title,
      slug: d.slug,
      status: d.status,
      organization: { id: d.organizationId.toString(), name: organizationName },
      startsAt: d.startsAt?.toISOString() ?? null,
      reviewStatus: (d.moderation?.reviewStatus ?? 'not_required') as EventReviewStatus,
      suspended: Boolean(d.moderation?.suspendedAt),
      reportCount: d.moderation?.reportCount ?? 0,
      ticketsSold: d.stats?.ticketsSold ?? 0,
      createdAt: (d.createdAt ?? new Date(0)).toISOString(),
    };
  }

  async detail(eventId: string): Promise<AdminEventDetail> {
    const event = await EventModel.findById(toObjectId(eventId, eventNotFound))
      .select('title slug status organizationId startsAt moderation stats createdAt')
      .lean();
    if (!event) throw eventNotFound();
    const [org, reports, history] = await Promise.all([
      OrganizationModel.findById(event.organizationId).select('name').lean(),
      EventReportModel.find({ eventId: event._id }).sort({ createdAt: -1 }).limit(50).lean(),
      AuditLogModel.find({ targetType: 'event', targetId: eventId })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
    ]);
    const reporters = await UserModel.find({ _id: { $in: reports.map((r) => r.userId) } })
      .select('email')
      .lean();
    const email = new Map(reporters.map((u) => [u._id.toString(), u.email]));
    return {
      ...this.row(event, org?.name ?? ''),
      reviewNote: event.moderation?.reviewNote ?? null,
      suspensionReason: event.moderation?.suspensionReason ?? null,
      reports: reports.map((r) => ({
        id: r._id.toString(),
        reason: r.reason,
        details: r.details ?? null,
        reporterEmail: email.get(r.userId.toString()) ?? '',
        createdAt: (r as unknown as { createdAt: Date }).createdAt.toISOString(),
      })),
      history: await auditDtos(history),
    };
  }

  /**
   * approve / reject / request_changes: the pre-publish review.
   * unpublish: published → draft, only while nothing is sold (else suspend).
   * suspend / restore: hide everywhere public and stop sales, or undo it.
   */
  async act(
    actorId: string,
    eventId: string,
    action: EventModerationAction,
    note: string | null,
    context: RequestContext,
  ): Promise<AdminEventDetail> {
    const id = toObjectId(eventId, eventNotFound);
    const event = await EventModel.findById(id)
      .select('status organizationId moderation stats')
      .lean();
    if (!event) throw eventNotFound();
    const now = new Date();
    const needNote = ['reject', 'request_changes', 'suspend', 'unpublish'].includes(action);
    if (needNote && !note) throw AppError.badRequest('A reason is required', 'REASON_REQUIRED');
    const conflict = (message: string) => AppError.conflict(message, 'INVALID_MODERATION_ACTION');

    let filter: Record<string, unknown> = { _id: id };
    let set: Record<string, unknown> = {};
    switch (action) {
      case 'approve':
      case 'reject':
      case 'request_changes': {
        const to = {
          approve: 'approved',
          reject: 'rejected',
          request_changes: 'changes_requested',
        }[action];
        filter = {
          _id: id,
          'moderation.reviewStatus': { $in: ['pending', 'not_required', 'changes_requested'] },
        };
        set = {
          'moderation.reviewStatus': to,
          'moderation.reviewNote': note,
          'moderation.reviewedAt': now,
          'moderation.reviewedBy': new Types.ObjectId(actorId),
        };
        break;
      }
      case 'unpublish':
        if (event.status !== 'published')
          throw conflict('Only published events can be unpublished');
        if ((event.stats?.ticketsSold ?? 0) > 0) {
          throw conflict('Tickets were sold: suspend the event instead of unpublishing it');
        }
        filter = { _id: id, status: 'published', 'stats.ticketsSold': { $in: [0, null] } };
        set = { status: 'draft', 'moderation.reviewNote': note };
        break;
      case 'suspend':
        filter = { _id: id, 'moderation.suspendedAt': null };
        set = { 'moderation.suspendedAt': now, 'moderation.suspensionReason': note };
        break;
      case 'restore':
        filter = { _id: id, 'moderation.suspendedAt': { $ne: null } };
        set = { 'moderation.suspendedAt': null, 'moderation.suspensionReason': null };
        break;
    }
    const result = await EventModel.updateOne(filter, { $set: set });
    if (result.modifiedCount !== 1)
      throw conflict(`This event can't be ${action.replace('_', ' ')}d now`);
    if (action === 'suspend' || action === 'restore') {
      await EventReportModel.updateMany(
        { eventId: id, resolvedAt: null },
        { $set: { resolvedAt: now } },
      );
    }
    await this.audit.record({
      action: `event.moderation.${action}`,
      actorUserId: actorId,
      organizationId: event.organizationId.toString(),
      target: { type: 'event', id: eventId },
      metadata: { note },
      context,
    });
    return this.detail(eventId);
  }
}
