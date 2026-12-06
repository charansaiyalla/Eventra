import type {
  ModerationReview,
  MyReviewState,
  PaginatedResult,
  Review,
  ReviewReportReason,
  ReviewStatus,
  ReviewSummary,
} from '@eventra/shared';
import { Types } from 'mongoose';

import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { isDuplicateKey, paginationMeta, toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import { IssuedTicketModel } from '../digital-tickets/issued-ticket.model.js';
import { EventModel } from '../events/event.model.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { UserModel } from '../users/user.model.js';

import { ReviewModel, ReviewReportModel, type LeanReview } from './review.model.js';

const eventNotFound = () => AppError.notFound('Event not found', 'EVENT_NOT_FOUND');
const reviewNotFound = () => AppError.notFound('Review not found', 'REVIEW_NOT_FOUND');

/** pre: reviews wait for a moderator; post: published at once, moderated afterwards. */
export type ReviewModerationMode = 'pre' | 'post';

export interface ReviewInput {
  rating: number;
  title?: string | null | undefined;
  body: string;
}

/**
 * Verified reviews: only users with a checked-in (used) ticket for the event
 * may review it, once. Public pages show published reviews only.
 */
export class ReviewsService {
  private moderationMode: () => Promise<ReviewModerationMode> = () => Promise.resolve('pre');

  constructor(
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  private writeGuard: () => Promise<void> = () => Promise.resolve();

  /** Feature flag (Module 24): reviews can be switched off platform-wide. */
  setWriteGuard(guard: () => Promise<void>): void {
    this.writeGuard = guard;
  }

  /** Platform settings (Module 24) decide pre- or post-moderation. */
  setModerationMode(provider: () => Promise<ReviewModerationMode>): void {
    this.moderationMode = provider;
  }

  private async publicEvent(slug: string) {
    const event = await EventModel.findOne({
      slug,
      status: { $in: ['published', 'cancelled', 'archived'] },
    })
      .select('_id organizationId title status')
      .lean();
    if (!event) throw eventNotFound();
    return event;
  }

  private async authors(reviews: LeanReview[]) {
    const users = await UserModel.find({ _id: { $in: reviews.map((r) => r.userId) } })
      .select('name email')
      .lean();
    return new Map(users.map((u) => [u._id.toString(), u]));
  }

  /** "Asha R." — first name and initial only on public pages. */
  private publicName(name: string | undefined): string {
    if (!name) return 'Former attendee';
    const [first, ...rest] = name.trim().split(/\s+/);
    const last = rest.at(-1);
    return last ? `${first} ${last[0]!.toUpperCase()}.` : first!;
  }

  private dto(r: LeanReview, authorName: string, withStatus = false): Review {
    return {
      id: r._id.toString(),
      eventId: r.eventId.toString(),
      rating: r.rating,
      title: r.title ?? null,
      body: r.body,
      authorName,
      createdAt: r.createdAt.toISOString(),
      ...(withStatus && { status: r.status }),
    };
  }

  async summary(eventId: Types.ObjectId): Promise<ReviewSummary> {
    const rows = await ReviewModel.aggregate<{ _id: number; n: number }>([
      { $match: { eventId, status: 'published' } },
      { $group: { _id: '$rating', n: { $sum: 1 } } },
    ]);
    const distribution: ReviewSummary['distribution'] = [0, 0, 0, 0, 0];
    let count = 0;
    let sum = 0;
    for (const row of rows) {
      distribution[row._id - 1] = row.n;
      count += row.n;
      sum += row._id * row.n;
    }
    return { average: count ? Math.round((sum / count) * 10) / 10 : null, count, distribution };
  }

  async listPublic(
    slug: string,
    page: number,
    limit: number,
  ): Promise<{ result: PaginatedResult<Review>; summary: ReviewSummary }> {
    const event = await this.publicEvent(slug);
    const filter = { eventId: event._id, status: 'published' as const };
    const [docs, total, summary] = await Promise.all([
      ReviewModel.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ReviewModel.countDocuments(filter),
      this.summary(event._id),
    ]);
    const authors = await this.authors(docs);
    return {
      result: {
        items: docs.map((d) =>
          this.dto(d as LeanReview, this.publicName(authors.get(d.userId.toString())?.name)),
        ),
        pagination: paginationMeta(page, limit, total),
      },
      summary,
    };
  }

  private async attended(userId: string, eventId: Types.ObjectId): Promise<boolean> {
    return Boolean(await IssuedTicketModel.exists({ userId, eventId, status: 'used' }));
  }

  async myState(userId: string, slug: string): Promise<MyReviewState> {
    const event = await this.publicEvent(slug);
    const [review, attended] = await Promise.all([
      ReviewModel.findOne({ eventId: event._id, userId }).lean(),
      this.attended(userId, event._id),
    ]);
    const user = await UserModel.findById(userId).select('name').lean();
    return {
      eligible: attended && !review,
      reason: review
        ? 'You already reviewed this event.'
        : attended
          ? null
          : 'Only attendees who checked in with a ticket can review this event.',
      review: review ? this.dto(review, this.publicName(user?.name), true) : null,
    };
  }

  async create(userId: string, slug: string, input: ReviewInput, context: RequestContext) {
    await this.writeGuard();
    const event = await this.publicEvent(slug);
    if (!(await this.attended(userId, event._id))) {
      throw new AppError({
        statusCode: 403,
        code: 'REVIEW_NOT_ELIGIBLE',
        message: 'Only attendees who checked in with a ticket can review this event.',
      });
    }
    const status: ReviewStatus = (await this.moderationMode()) === 'post' ? 'published' : 'pending';
    let review;
    try {
      review = await ReviewModel.create({
        eventId: event._id,
        organizationId: event.organizationId,
        userId,
        rating: input.rating,
        title: input.title ?? null,
        body: input.body,
        status,
      });
    } catch (err) {
      if (isDuplicateKey(err, 'event_user_unique')) {
        throw AppError.conflict('You already reviewed this event', 'REVIEW_EXISTS');
      }
      throw err;
    }
    await this.audit.record({
      action: 'review.created',
      actorUserId: userId,
      organizationId: event.organizationId.toString(),
      target: { type: 'review', id: review._id.toString() },
      metadata: { rating: input.rating, status },
      context,
    });
    return this.myState(userId, slug);
  }

  async update(userId: string, reviewId: string, input: ReviewInput): Promise<Review> {
    const status: ReviewStatus = (await this.moderationMode()) === 'post' ? 'published' : 'pending';
    const review = await ReviewModel.findOneAndUpdate(
      {
        _id: toObjectId(reviewId, reviewNotFound),
        userId,
        status: { $in: ['pending', 'published'] },
      },
      {
        $set: {
          rating: input.rating,
          title: input.title ?? null,
          body: input.body,
          // An edited review is moderated again (pre-moderation).
          status,
          reportCount: 0,
        },
      },
      { returnDocument: 'after' },
    ).lean();
    if (!review) throw reviewNotFound();
    await ReviewReportModel.deleteMany({ reviewId: review._id });
    const user = await UserModel.findById(userId).select('name').lean();
    return this.dto(review, this.publicName(user?.name), true);
  }

  async remove(userId: string, reviewId: string): Promise<void> {
    const deleted = await ReviewModel.findOneAndDelete({
      _id: toObjectId(reviewId, reviewNotFound),
      userId,
    }).lean();
    if (!deleted) throw reviewNotFound();
    await ReviewReportModel.deleteMany({ reviewId: deleted._id });
  }

  async report(userId: string, reviewId: string, reason: ReviewReportReason): Promise<void> {
    const review = await ReviewModel.findOne({
      _id: toObjectId(reviewId, reviewNotFound),
      status: 'published',
    })
      .select('userId')
      .lean();
    if (!review) throw reviewNotFound();
    if (review.userId.toString() === userId) {
      throw AppError.badRequest("You can't report your own review", 'CANNOT_REPORT_OWN_REVIEW');
    }
    try {
      await ReviewReportModel.create({ reviewId: review._id, userId, reason });
    } catch (err) {
      if (isDuplicateKey(err, 'review_user_unique')) return; // already reported: idempotent
      throw err;
    }
    await ReviewModel.updateOne({ _id: review._id }, { $inc: { reportCount: 1 } });
  }

  // --- Organizer & moderation -------------------------------------------------------------

  private async moderationDtos(docs: LeanReview[]): Promise<ModerationReview[]> {
    const [authors, events, reports] = await Promise.all([
      this.authors(docs),
      EventModel.find({ _id: { $in: docs.map((d) => d.eventId) } })
        .select('title')
        .lean(),
      ReviewReportModel.find({ reviewId: { $in: docs.map((d) => d._id) } })
        .select('reviewId reason')
        .lean(),
    ]);
    const titles = new Map(events.map((e) => [e._id.toString(), e.title]));
    return docs.map((d) => {
      const author = authors.get(d.userId.toString());
      return {
        ...this.dto(d, author?.name ?? 'Deleted user', true),
        status: d.status,
        eventTitle: titles.get(d.eventId.toString()) ?? 'Event',
        authorEmail: author?.email ?? '',
        reportCount: d.reportCount,
        reportReasons: [
          ...new Set(reports.filter((r) => r.reviewId.equals(d._id)).map((r) => r.reason)),
        ],
        moderationNote: d.moderationNote ?? null,
        moderatedAt: d.moderatedAt?.toISOString() ?? null,
      };
    });
  }

  /** Organizer view (read-only): published and hidden reviews of their event. */
  async listForOrganizer(
    org: OrganizationContext,
    eventId: string,
    page: number,
    limit: number,
  ): Promise<PaginatedResult<ModerationReview> & { summary: ReviewSummary }> {
    const event = await EventModel.findOne({
      _id: toObjectId(eventId, eventNotFound),
      organizationId: org.organizationId,
    })
      .select('_id')
      .lean();
    if (!event) throw eventNotFound();
    const filter = {
      eventId: event._id,
      status: { $in: ['published', 'hidden'] as ReviewStatus[] },
    };
    const [docs, total, summary] = await Promise.all([
      ReviewModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ReviewModel.countDocuments(filter),
      this.summary(event._id),
    ]);
    const items = (await this.moderationDtos(docs as LeanReview[])).map((r) => ({
      ...r,
      authorEmail: '', // organizers don't get reviewers' emails
    }));
    return { items, pagination: paginationMeta(page, limit, total), summary };
  }

  /** Platform moderation queue (super admins). */
  async moderationQueue(query: {
    status?: ReviewStatus | undefined;
    reported?: boolean | undefined;
    page: number;
    limit: number;
  }): Promise<PaginatedResult<ModerationReview>> {
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    if (query.reported) filter.reportCount = { $gt: 0 };
    const [docs, total] = await Promise.all([
      ReviewModel.find(filter)
        .sort({ reportCount: -1, createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      ReviewModel.countDocuments(filter),
    ]);
    return {
      items: await this.moderationDtos(docs),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }

  async moderate(
    actorId: string,
    reviewId: string,
    status: Exclude<ReviewStatus, 'pending'>,
    note: string | null,
    context: RequestContext,
  ): Promise<ModerationReview> {
    const allowedFrom: Record<string, ReviewStatus[]> = {
      published: ['pending', 'hidden'],
      hidden: ['published'],
      rejected: ['pending', 'published', 'hidden'],
    };
    const now = new Date();
    const review = await ReviewModel.findOneAndUpdate(
      { _id: toObjectId(reviewId, reviewNotFound), status: { $in: allowedFrom[status] } },
      {
        $set: {
          status,
          moderatedBy: new Types.ObjectId(actorId),
          moderatedAt: now,
          moderationNote: note,
        },
      },
      { returnDocument: 'after' },
    ).lean();
    if (!review) {
      if (!(await ReviewModel.exists({ _id: reviewId }))) throw reviewNotFound();
      throw AppError.conflict(`This review can't become ${status}`, 'INVALID_REVIEW_TRANSITION');
    }
    await this.audit.record({
      action: `review.${status}`,
      actorUserId: actorId,
      organizationId: review.organizationId.toString(),
      target: { type: 'review', id: reviewId },
      metadata: { note },
      context,
    });
    if (status === 'published' || status === 'rejected') {
      const event = await EventModel.findById(review.eventId).select('title slug').lean();
      await this.notifications.createOnce({
        userId: review.userId,
        type: status === 'published' ? 'review_published' : 'review_rejected',
        title: status === 'published' ? 'Your review is live' : "Your review wasn't published",
        body:
          status === 'published'
            ? `Thanks for reviewing ${event?.title ?? 'the event'}.`
            : `Your review of ${event?.title ?? 'the event'} didn't meet our guidelines.${note ? ` ${note}` : ''}`,
        link: event ? `/events/${event.slug}` : null,
        dedupeKey: `review-${status}:${reviewId}:${now.getTime()}`,
      });
    }
    return (await this.moderationDtos([review]))[0]!;
  }
}
