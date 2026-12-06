import {
  EDITABLE_EVENT_STATUSES,
  EVENT_LIMITS,
  EVENT_TRANSITIONS,
  type EventImage,
  type EventStatus,
  type OrganizerEvent,
  type OrganizerEventSummary,
  type PaginationMeta,
  type PublishIssue,
  type PublishReadiness,
} from '@eventra/shared';
import { Types } from 'mongoose';

import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { buildImageUrl, type MediaService } from '../../infrastructure/media/cloudinary.js';
import { AppError } from '../../utils/app-error.js';
import { escapeRegex, isDuplicateKey, paginationMeta, toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import type { CategoriesService } from '../catalog/categories.service.js';
import {
  normalizeLocation,
  serializeLocation,
  toStoredLocation,
  type EventLocationInputParsed,
} from '../locations/location.js';
import type { VenuesService } from '../venues/venues.service.js';
import { nextAvailableSlug, slugify } from '../organizations/slug.js';

import { EventModel, type Event } from './event.model.js';
import { refundRulesOf } from './refund-rules.js';
import type { CreateEventInput, ListEventsQuery, UpdateEventInput } from './events.schemas.js';

type WithId<T> = T & { _id: Types.ObjectId };
/** A lean event document. */
export type LeanEvent = Omit<Event, 'coverImage' | 'gallery'> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
  coverImage: WithId<NonNullable<Event['coverImage']>> | null;
  gallery: WithId<Event['gallery'][number]>[];
};

/** Additional publish requirements contributed by other modules (e.g. tickets). */
export type PublishCheck = (event: LeanEvent) => Promise<PublishIssue[]>;
/** Returns a reason when an event must not be unpublished/archived (e.g. tickets sold). */
export type LifecycleBlocker = (event: LeanEvent) => Promise<string | null>;
/** Runs after any status change (publish, unpublish, cancel, archive). Must be idempotent. */
export type StatusListener = (event: LeanEvent) => Promise<void>;
/** Runs after an event is cancelled (release reservations, start refunds, notify). Must be idempotent. */
export type CancellationHandler = (event: LeanEvent, actorId: string) => Promise<void>;

const DAY_MS = 86_400_000;
const notFound = () => AppError.notFound('Event not found', 'EVENT_NOT_FOUND');

function iso(date: Date | null | undefined): string | null {
  return date ? date.toISOString() : null;
}

export class EventsService {
  private readonly publishChecks: PublishCheck[] = [];
  private readonly unpublishBlockers: LifecycleBlocker[] = [];
  private readonly cancellationHandlers: CancellationHandler[] = [];
  private readonly statusListeners: StatusListener[] = [];

  constructor(
    private readonly categories: CategoriesService,
    private readonly media: MediaService,
    private readonly audit: AuditService,
    private readonly venues: VenuesService,
  ) {
    categories.registerReferenceCounter((categoryId) =>
      EventModel.countDocuments({ categoryIds: categoryId }),
    );
  }

  registerPublishCheck(check: PublishCheck): void {
    this.publishChecks.push(check);
  }
  registerUnpublishBlocker(blocker: LifecycleBlocker): void {
    this.unpublishBlockers.push(blocker);
  }
  registerCancellationHandler(handler: CancellationHandler): void {
    this.cancellationHandlers.push(handler);
  }
  registerStatusListener(listener: StatusListener): void {
    this.statusListeners.push(listener);
  }

  private async notifyStatus(event: LeanEvent): Promise<void> {
    for (const listener of this.statusListeners) await listener(event);
  }

  // --- Serialization --------------------------------------------------------------------

  imageDto(image: LeanEvent['coverImage'] | null | undefined): EventImage | null {
    if (!image) return null;
    const cloud = this.media.cloudName;
    return {
      id: image._id.toString(),
      url: buildImageUrl(cloud, image, 'c_limit,w_1600,f_auto,q_auto'),
      thumbnailUrl: buildImageUrl(cloud, image, 'c_fill,w_480,h_270,f_auto,q_auto'),
      alt: image.alt ?? null,
      width: image.width ?? null,
      height: image.height ?? null,
    };
  }

  async serialize(event: LeanEvent): Promise<OrganizerEvent> {
    const ids = [event.categoryId, event.subcategoryId].filter((id): id is Types.ObjectId =>
      Boolean(id),
    );
    const categories = await this.categories.getMany(ids);
    const ref = (id: Types.ObjectId | null | undefined) => {
      const doc = id ? categories.get(id.toString()) : undefined;
      return doc
        ? { id: doc._id.toString(), name: doc.name, slug: doc.slug, isActive: doc.isActive }
        : null;
    };
    return {
      id: event._id.toString(),
      organizationId: event.organizationId.toString(),
      title: event.title,
      slug: event.slug,
      summary: event.summary ?? null,
      description: event.description ?? null,
      category: ref(event.categoryId),
      subcategory: ref(event.subcategoryId),
      tags: event.tags ?? [],
      startsAt: iso(event.startsAt),
      endsAt: iso(event.endsAt),
      timezone: event.timezone,
      salesStartAt: iso(event.salesStartAt),
      salesEndAt: iso(event.salesEndAt),
      location: serializeLocation(event.location as never),
      coverImage: this.imageDto(event.coverImage),
      gallery: (event.gallery ?? []).map((image) => this.imageDto(image)!),
      policies: {
        ageLimit: event.policies?.ageLimit ?? null,
        refundPolicyText: event.policies?.refundPolicyText ?? null,
        additionalInfo: event.policies?.additionalInfo ?? null,
        refundRules: refundRulesOf(event.policies?.refundRules),
      },
      visibility: event.visibility,
      status: event.status,
      isFeatured: event.isFeatured,
      pricing: {
        currency: event.pricing?.currency ?? 'INR',
        minPrice: event.pricing?.minPrice ?? null,
        maxPrice: event.pricing?.maxPrice ?? null,
        available: event.pricing?.available ?? false,
      },
      publishedAt: iso(event.publishedAt),
      cancellation: event.cancellation
        ? {
            reason: event.cancellation.reason,
            cancelledAt: event.cancellation.cancelledAt.toISOString(),
            cancelledBy: event.cancellation.cancelledBy?.toString() ?? null,
          }
        : null,
      archivedAt: iso(event.archivedAt),
      createdAt: event.createdAt.toISOString(),
      updatedAt: event.updatedAt.toISOString(),
      version: event.revision,
    };
  }

  private summary(event: LeanEvent): OrganizerEventSummary {
    return {
      id: event._id.toString(),
      title: event.title,
      slug: event.slug,
      status: event.status,
      startsAt: iso(event.startsAt),
      timezone: event.timezone,
      city: event.location?.city ?? null,
      locationType: (event.location?.type as OrganizerEventSummary['locationType']) ?? null,
      coverImageUrl: this.imageDto(event.coverImage)?.thumbnailUrl ?? null,
      updatedAt: event.updatedAt.toISOString(),
    };
  }

  // --- Loading ---------------------------------------------------------------------------

  /** Loads an event of THIS organization (other tenants' events are simply not found). */
  async load(
    org: Pick<OrganizationContext, 'organizationId'>,
    eventId: string,
  ): Promise<LeanEvent> {
    const event = await EventModel.findOne({
      _id: toObjectId(eventId, notFound),
      organizationId: org.organizationId,
    }).lean();
    if (!event) throw notFound();
    return event as LeanEvent;
  }

  async get(org: OrganizationContext, eventId: string): Promise<OrganizerEvent> {
    return this.serialize(await this.load(org, eventId));
  }

  async getBySlug(org: OrganizationContext, slug: string): Promise<OrganizerEvent> {
    const event = await EventModel.findOne({ slug, organizationId: org.organizationId }).lean();
    if (!event) throw notFound();
    return this.serialize(event as LeanEvent);
  }

  async list(
    org: OrganizationContext,
    query: ListEventsQuery,
  ): Promise<{ items: OrganizerEventSummary[]; pagination: PaginationMeta }> {
    const filter: Record<string, unknown> = {
      organizationId: new Types.ObjectId(org.organizationId),
    };
    if (query.status) filter.status = query.status;
    // Organizer lists are bounded per organization, so an anchored-or-not regex here
    // only scans one tenant's events (backed by org_status_updated).
    if (query.q) filter.title = { $regex: escapeRegex(query.q), $options: 'i' };
    const sort: Record<string, 1 | -1> =
      query.sort === 'starts' ? { startsAt: 1, _id: 1 } : { updatedAt: -1, _id: -1 };
    const [items, total] = await Promise.all([
      EventModel.find(filter)
        .sort(sort)
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      EventModel.countDocuments(filter),
    ]);
    return {
      items: items.map((event) => this.summary(event as LeanEvent)),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }

  // --- Validation helpers ------------------------------------------------------------------

  private async reserveSlug(title: string): Promise<string> {
    const base = slugify(title, 'event').slice(0, 80).replace(/-+$/g, '') || 'event';
    const taken = await EventModel.find({ slug: { $regex: `^${escapeRegex(base)}(-\\d+)?$` } })
      .select('slug')
      .lean();
    return nextAvailableSlug(
      base,
      taken.map((doc) => doc.slug),
    );
  }

  /** Category must be active; a subcategory must be an active child of it. */
  private async resolveCategories(
    categoryId: string | null | undefined,
    subcategoryId: string | null | undefined,
    current?: { categoryId: Types.ObjectId | null; subcategoryId: Types.ObjectId | null },
  ): Promise<{ categoryId: Types.ObjectId | null; subcategoryId: Types.ObjectId | null }> {
    const nextCategory =
      categoryId === undefined ? (current?.categoryId?.toString() ?? null) : categoryId;
    let nextSub =
      subcategoryId === undefined ? (current?.subcategoryId?.toString() ?? null) : subcategoryId;
    // Changing the category clears a subcategory that no longer fits.
    if (categoryId !== undefined && subcategoryId === undefined) nextSub = null;

    let categoryOid: Types.ObjectId | null = null;
    if (nextCategory) {
      const unchanged = current?.categoryId?.toString() === nextCategory;
      if (!unchanged) {
        const category = await this.categories.assertSelectable(nextCategory);
        if (category.parentId) {
          throw AppError.badRequest(
            'Choose a top-level category; use subcategory for the rest',
            'INVALID_CATEGORY',
          );
        }
      }
      categoryOid = new Types.ObjectId(nextCategory);
    }
    let subOid: Types.ObjectId | null = null;
    if (nextSub) {
      if (!categoryOid) throw AppError.badRequest('Choose a category first', 'INVALID_CATEGORY');
      const unchanged = current?.subcategoryId?.toString() === nextSub;
      if (!unchanged) {
        const sub = await this.categories.assertSelectable(nextSub);
        if (sub.parentId?.toString() !== categoryOid.toString()) {
          throw AppError.badRequest(
            'This subcategory belongs to another category',
            'INVALID_CATEGORY',
          );
        }
      }
      subOid = new Types.ObjectId(nextSub);
    }
    return { categoryId: categoryOid, subcategoryId: subOid };
  }

  /**
   * Normalizes an event location. Online events never reference a venue; a
   * referenced venue must be an active venue of this organization and its
   * address becomes the event's snapshot.
   */
  private async buildLocation(organizationId: string, input: EventLocationInputParsed | null) {
    if (!input) return null;
    const normalized = normalizeLocation(input);
    if (normalized.type !== 'online' && input.venueId) {
      return toStoredLocation(
        await this.venues.resolveForEvent(organizationId, input.venueId, normalized),
      );
    }
    return toStoredLocation({ ...normalized, venueId: null });
  }

  /** Field-level schedule consistency, applied to drafts too (whatever is filled in). */
  private scheduleIssues(state: {
    startsAt: Date | null;
    endsAt: Date | null;
    salesStartAt: Date | null;
    salesEndAt: Date | null;
  }): PublishIssue[] {
    const issues: PublishIssue[] = [];
    const { startsAt, endsAt, salesStartAt, salesEndAt } = state;
    if (startsAt && endsAt) {
      if (endsAt <= startsAt)
        issues.push({ field: 'endsAt', message: 'The event must end after it starts' });
      else if (endsAt.getTime() - startsAt.getTime() > EVENT_LIMITS.maxDurationDays * DAY_MS) {
        issues.push({
          field: 'endsAt',
          message: `Events can last at most ${EVENT_LIMITS.maxDurationDays} days`,
        });
      }
    }
    if (salesStartAt && salesEndAt && salesEndAt <= salesStartAt) {
      issues.push({ field: 'salesEndAt', message: 'Sales must end after they start' });
    }
    if (salesEndAt && endsAt && salesEndAt > endsAt) {
      issues.push({ field: 'salesEndAt', message: 'Sales must end by the time the event ends' });
    }
    if (salesStartAt && endsAt && salesStartAt >= endsAt) {
      issues.push({ field: 'salesStartAt', message: 'Sales must start before the event ends' });
    }
    return issues;
  }

  private assertSchedule(state: Parameters<EventsService['scheduleIssues']>[0]): void {
    const issues = this.scheduleIssues(state);
    if (issues.length > 0) {
      throw new AppError({
        statusCode: 400,
        code: 'INVALID_SCHEDULE',
        message: issues[0]!.message,
        details: issues,
      });
    }
  }

  /** Everything required before an event can be (or stay) published. */
  async readiness(event: LeanEvent, now = new Date()): Promise<PublishReadiness> {
    const issues: PublishIssue[] = [];
    const warnings: PublishIssue[] = [];
    if (!event.summary) issues.push({ field: 'summary', message: 'Add a short description' });
    if (!event.description || event.description.length < EVENT_LIMITS.descriptionMinToPublish) {
      issues.push({
        field: 'description',
        message: `Write a description of at least ${EVENT_LIMITS.descriptionMinToPublish} characters`,
      });
    }
    if (!event.categoryId) {
      issues.push({ field: 'categoryId', message: 'Choose a category' });
    } else {
      const cats = await this.categories.getMany(
        [event.categoryId, event.subcategoryId].filter((id): id is Types.ObjectId => Boolean(id)),
      );
      if ([...cats.values()].some((c) => !c.isActive) || cats.size === 0) {
        issues.push({ field: 'categoryId', message: 'The chosen category is no longer available' });
      }
    }
    if (!event.startsAt) issues.push({ field: 'startsAt', message: 'Set a start date and time' });
    else if (event.startsAt <= now && event.status === 'draft') {
      issues.push({ field: 'startsAt', message: 'The start time is in the past' });
    }
    if (!event.endsAt) issues.push({ field: 'endsAt', message: 'Set an end date and time' });
    else if (event.endsAt <= now)
      issues.push({ field: 'endsAt', message: 'The event has already ended' });
    issues.push(
      ...this.scheduleIssues({
        startsAt: event.startsAt ?? null,
        endsAt: event.endsAt ?? null,
        salesStartAt: event.salesStartAt ?? null,
        salesEndAt: event.salesEndAt ?? null,
      }),
    );
    if (!event.location?.type)
      issues.push({ field: 'location', message: 'Add where the event happens' });
    else if (event.location.type !== 'online' && !event.location.city) {
      issues.push({ field: 'location', message: 'Add the city of the venue' });
    }
    for (const check of this.publishChecks) issues.push(...(await check(event)));
    if (!event.coverImage)
      warnings.push({ field: 'coverImage', message: 'Events with a cover image sell better' });
    return { ready: issues.length === 0, issues, warnings };
  }

  private assertTransition(from: EventStatus, to: EventStatus): void {
    if (!EVENT_TRANSITIONS[from].includes(to)) {
      throw new AppError({
        statusCode: 409,
        code: 'INVALID_EVENT_TRANSITION',
        message: `A ${from} event can't become ${to}`,
        details: { from, to },
      });
    }
  }

  /**
   * Applies `$set` only if the event is still in `fromStatuses` (and at the
   * expected revision when given), bumping the revision. Losing a race yields
   * 409 instead of silently overwriting another editor's change.
   */
  private async conditionalUpdate(
    event: LeanEvent,
    set: Record<string, unknown>,
    options: {
      fromStatuses: readonly EventStatus[];
      expectedVersion?: number | undefined;
      unset?: string[];
    },
  ): Promise<LeanEvent> {
    const filter: Record<string, unknown> = {
      _id: event._id,
      organizationId: event.organizationId,
      status: { $in: options.fromStatuses },
      revision: options.expectedVersion ?? event.revision,
    };
    const updated = await EventModel.findOneAndUpdate(
      filter,
      { $set: set, $inc: { revision: 1 } },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) {
      throw new AppError({
        statusCode: 409,
        code: 'EVENT_CHANGED',
        message: 'This event was changed by someone else. Reload and try again.',
      });
    }
    return updated as LeanEvent;
  }

  // --- Commands ---------------------------------------------------------------------------

  async create(
    org: OrganizationContext,
    userId: string,
    input: CreateEventInput,
    context: RequestContext,
  ): Promise<OrganizerEvent> {
    const { categoryId, subcategoryId } = await this.resolveCategories(
      input.categoryId,
      input.subcategoryId,
    );
    const schedule = {
      startsAt: input.startsAt ?? null,
      endsAt: input.endsAt ?? null,
      salesStartAt: input.salesStartAt ?? null,
      salesEndAt: input.salesEndAt ?? null,
    };
    this.assertSchedule(schedule);
    const location = await this.buildLocation(org.organizationId, input.location ?? null);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const slug = await this.reserveSlug(input.title);
      try {
        const doc = await EventModel.create({
          organizationId: org.organizationId,
          title: input.title,
          slug,
          summary: input.summary ?? null,
          description: input.description ?? null,
          categoryId,
          subcategoryId,
          categoryIds: [categoryId, subcategoryId].filter(
            (id): id is Types.ObjectId => id !== null,
          ),
          tags: input.tags ?? [],
          ...schedule,
          timezone: input.timezone ?? 'Asia/Kolkata',
          location,
          policies: input.policies ?? {},
          visibility: input.visibility ?? 'public',
          status: 'draft',
          createdBy: userId,
          updatedBy: userId,
        });
        await this.audit.record({
          action: 'event.created',
          actorUserId: userId,
          organizationId: org.organizationId,
          target: { type: 'event', id: doc._id.toString() },
          context,
        });
        return this.serialize(doc.toObject() as LeanEvent);
      } catch (err) {
        if (!isDuplicateKey(err, 'slug_unique')) throw err;
      }
    }
    throw AppError.conflict(
      'Could not reserve a unique link for this event, try again',
      'SLUG_CONFLICT',
    );
  }

  async update(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    input: UpdateEventInput,
    context: RequestContext,
  ): Promise<OrganizerEvent> {
    const event = await this.load(org, eventId);
    const status = event.status;
    if (!EDITABLE_EVENT_STATUSES.includes(status)) {
      throw AppError.conflict(`A ${status} event can't be edited`, 'EVENT_READ_ONLY');
    }
    if (input.expectedVersion !== undefined && input.expectedVersion !== event.revision) {
      throw new AppError({
        statusCode: 409,
        code: 'EVENT_CHANGED',
        message: 'This event was changed by someone else. Reload and try again.',
      });
    }

    const set: Record<string, unknown> = { updatedBy: new Types.ObjectId(userId) };
    const { expectedVersion, location, policies, ...fields } = input;
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && key !== 'categoryId' && key !== 'subcategoryId') set[key] = value;
    }
    if (input.categoryId !== undefined || input.subcategoryId !== undefined) {
      const resolved = await this.resolveCategories(input.categoryId, input.subcategoryId, {
        categoryId: event.categoryId ?? null,
        subcategoryId: event.subcategoryId ?? null,
      });
      Object.assign(set, resolved, {
        categoryIds: [resolved.categoryId, resolved.subcategoryId].filter(Boolean),
      });
    }
    // Same rules as creation: a referenced venue must be an active venue of
    // this organization, and its address becomes the event's snapshot.
    if (location !== undefined)
      set.location = await this.buildLocation(org.organizationId, location);
    if (policies) {
      for (const [key, value] of Object.entries(policies)) {
        if (value !== undefined) set[`policies.${key}`] = value;
      }
    }

    const next = { ...event, ...set } as LeanEvent;
    this.assertSchedule({
      startsAt: next.startsAt ?? null,
      endsAt: next.endsAt ?? null,
      salesStartAt: next.salesStartAt ?? null,
      salesEndAt: next.salesEndAt ?? null,
    });

    // A published event must stay publishable, and can't be moved into the past.
    const significant = ['startsAt', 'endsAt', 'location', 'timezone'].filter((key) => key in set);
    if (status === 'published') {
      if (input.startsAt && input.startsAt <= new Date()) {
        throw AppError.badRequest(
          'A published event cannot be moved into the past',
          'INVALID_SCHEDULE',
        );
      }
      // Policies don't affect readiness; the merged event is only checked for completeness.
      const readiness = await this.readiness(next);
      if (!readiness.ready) {
        throw new AppError({
          statusCode: 400,
          code: 'EVENT_INCOMPLETE',
          message: 'A published event must keep all required information',
          details: readiness.issues,
        });
      }
    }

    const updated = await this.conditionalUpdate(event, set, {
      fromStatuses: [status],
      expectedVersion,
    });
    await this.audit.record({
      action: 'event.updated',
      actorUserId: userId,
      organizationId: org.organizationId,
      target: { type: 'event', id: eventId },
      metadata: {
        fields: Object.keys(input).filter((key) => key !== 'expectedVersion'),
        ...(status === 'published' &&
          significant.length > 0 && { significantChanges: significant }),
      },
      context,
    });
    return this.serialize(updated);
  }

  async getReadiness(org: OrganizationContext, eventId: string): Promise<PublishReadiness> {
    return this.readiness(await this.load(org, eventId));
  }

  async publish(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    expectedVersion: number | undefined,
    context: RequestContext,
  ): Promise<OrganizerEvent> {
    const event = await this.load(org, eventId);
    this.assertTransition(event.status, 'published');
    const readiness = await this.readiness(event);
    if (!readiness.ready) {
      throw new AppError({
        statusCode: 400,
        code: 'EVENT_INCOMPLETE',
        message: 'Complete the required information before publishing',
        details: readiness.issues,
      });
    }
    const now = new Date();
    const updated = await this.conditionalUpdate(
      event,
      {
        status: 'published',
        publishedAt: now,
        publishedBy: new Types.ObjectId(userId),
        firstPublishedAt: event.firstPublishedAt ?? now,
        updatedBy: new Types.ObjectId(userId),
      },
      { fromStatuses: ['draft'], expectedVersion },
    );
    await this.audit.record({
      action: 'event.published',
      actorUserId: userId,
      organizationId: org.organizationId,
      target: { type: 'event', id: eventId },
      context,
    });
    await this.notifyStatus(updated);
    return this.serialize(await this.load(org, eventId));
  }

  async unpublish(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    context: RequestContext,
  ) {
    const event = await this.load(org, eventId);
    this.assertTransition(event.status, 'draft');
    for (const blocker of this.unpublishBlockers) {
      const reason = await blocker(event);
      if (reason) throw AppError.conflict(reason, 'EVENT_HAS_SALES');
    }
    const updated = await this.conditionalUpdate(
      event,
      { status: 'draft', publishedAt: null, updatedBy: new Types.ObjectId(userId) },
      { fromStatuses: ['published'] },
    );
    await this.audit.record({
      action: 'event.unpublished',
      actorUserId: userId,
      organizationId: org.organizationId,
      target: { type: 'event', id: eventId },
      context,
    });
    await this.notifyStatus(updated);
    return this.serialize(await this.load(org, eventId));
  }

  /**
   * Cancels a published event. The status flip is atomic and conditional, so
   * new reservations stop immediately (reservations re-check the status);
   * registered handlers then release inventory and start refunds. Handlers
   * are idempotent and are also re-run by reconciliation if this process dies.
   */
  async cancel(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    reason: string,
    context: RequestContext,
  ): Promise<OrganizerEvent> {
    const event = await this.load(org, eventId);
    this.assertTransition(event.status, 'cancelled');
    const updated = await this.conditionalUpdate(
      event,
      {
        status: 'cancelled',
        cancellation: { reason, cancelledAt: new Date(), cancelledBy: new Types.ObjectId(userId) },
        'pricing.available': false,
        isFeatured: false,
        updatedBy: new Types.ObjectId(userId),
      },
      { fromStatuses: ['published'] },
    );
    await this.audit.record({
      action: 'event.cancelled',
      actorUserId: userId,
      organizationId: org.organizationId,
      target: { type: 'event', id: eventId },
      metadata: { reasonLength: reason.length },
      context,
    });
    await this.notifyStatus(updated);
    await this.runCancellationHandlers(updated, userId);
    return this.serialize(updated);
  }

  async runCancellationHandlers(event: LeanEvent, actorId: string): Promise<void> {
    for (const handler of this.cancellationHandlers) await handler(event, actorId);
  }

  /** Archive keeps the record forever, read-only. Published events must have ended (or be cancelled first). */
  async archive(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    context: RequestContext,
  ) {
    const event = await this.load(org, eventId);
    const status = event.status;
    this.assertTransition(status, 'archived');
    if (status === 'published' && (!event.endsAt || event.endsAt > new Date())) {
      throw AppError.conflict(
        'Cancel the event, or wait until it has ended, before archiving it',
        'EVENT_NOT_ENDED',
      );
    }
    const updated = await this.conditionalUpdate(
      event,
      {
        status: 'archived',
        archivedAt: new Date(),
        archivedBy: new Types.ObjectId(userId),
        'pricing.available': false,
        isFeatured: false,
        updatedBy: new Types.ObjectId(userId),
      },
      { fromStatuses: [status] },
    );
    await this.audit.record({
      action: 'event.archived',
      actorUserId: userId,
      organizationId: org.organizationId,
      target: { type: 'event', id: eventId },
      context,
    });
    return this.serialize(updated);
  }

  /** Only drafts that were never published can be deleted; everything else is archived. */
  async remove(org: OrganizationContext, userId: string, eventId: string, context: RequestContext) {
    const event = await this.load(org, eventId);
    if (event.status !== 'draft' || event.firstPublishedAt) {
      throw AppError.conflict(
        'Only unpublished drafts can be deleted. Archive it instead.',
        'EVENT_NOT_DELETABLE',
      );
    }
    const result = await EventModel.deleteOne({
      _id: event._id,
      organizationId: event.organizationId,
      status: 'draft',
      firstPublishedAt: null,
    });
    if (result.deletedCount === 0)
      throw AppError.conflict('This event changed, reload and try again', 'EVENT_CHANGED');
    await this.audit.record({
      action: 'event.deleted',
      actorUserId: userId,
      organizationId: org.organizationId,
      target: { type: 'event', id: eventId },
      metadata: { title: event.title },
      context,
    });
    return event;
  }

  /** Copies content into a new draft. Dates and sales windows are cleared; images are shared references. */
  async duplicate(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    context: RequestContext,
  ) {
    const source = await this.load(org, eventId);
    const title = `Copy of ${source.title}`.slice(0, EVENT_LIMITS.titleMax);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const slug = await this.reserveSlug(title);
      try {
        const doc = await EventModel.create({
          organizationId: source.organizationId,
          title,
          slug,
          summary: source.summary,
          description: source.description,
          categoryId: source.categoryId,
          subcategoryId: source.subcategoryId,
          categoryIds: source.categoryIds,
          tags: source.tags,
          timezone: source.timezone,
          location: source.location,
          coverImage: source.coverImage
            ? { ...source.coverImage, _id: new Types.ObjectId() }
            : null,
          gallery: (source.gallery ?? []).map((image) => ({ ...image, _id: new Types.ObjectId() })),
          policies: source.policies,
          visibility: source.visibility,
          status: 'draft',
          createdBy: userId,
          updatedBy: userId,
        });
        await this.audit.record({
          action: 'event.duplicated',
          actorUserId: userId,
          organizationId: org.organizationId,
          target: { type: 'event', id: doc._id.toString() },
          metadata: { sourceEventId: eventId },
          context,
        });
        return this.serialize(doc.toObject() as LeanEvent);
      } catch (err) {
        if (!isDuplicateKey(err, 'slug_unique')) throw err;
      }
    }
    throw AppError.conflict(
      'Could not reserve a unique link for this event, try again',
      'SLUG_CONFLICT',
    );
  }
}
