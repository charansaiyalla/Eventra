import type {
  OrganizerProfile,
  PaginatedResult,
  PublicEventDetail,
  PublicEventSummary,
} from '@eventra/shared';

import { AppError } from '../../utils/app-error.js';
import { paginationMeta } from '../../utils/mongo.js';
import type { CategoriesService } from '../catalog/categories.service.js';
import { CategoryModel } from '../catalog/category.model.js';
import { buildDiscoveryQuery, type DiscoveryQuery } from '../discovery/discovery.js';
import { refundRulesOf } from '../events/refund-rules.js';
import { EventModel } from '../events/event.model.js';
import type { EventsService, LeanEvent } from '../events/events.service.js';
import { serializeLocation } from '../locations/location.js';
import { toPublicOrganization } from '../organizations/organization.serializer.js';
import { OrganizationModel } from '../organizations/organization.model.js';
import type { TicketsService } from '../tickets/tickets.service.js';

import type { PublicEventsService } from './public-events.service.js';

const eventNotFound = () => AppError.notFound('Event not found', 'EVENT_NOT_FOUND');
const organizerNotFound = () => AppError.notFound('Organizer not found', 'ORGANIZER_NOT_FOUND');

/** Upper bound on counted matches; keeps count queries cheap on huge result sets. */
const MAX_COUNT = 5_000;

/**
 * Public search, event pages and organizer profiles.
 *
 * Search uses the MongoDB text index for keywords and the compound
 * (status, visibility, …) indexes for filters; results are paginated with a
 * stable sort and bounded page sizes. Only published, public, not-ended events
 * of non-suspended organizers are ever returned by search.
 */
export class EventSearchService {
  constructor(
    private readonly publicEvents: PublicEventsService,
    private readonly categories: CategoriesService,
    private readonly events: EventsService,
    private readonly tickets: TicketsService,
  ) {}

  private async activePublicOrganizer(slug: string) {
    return OrganizationModel.findOne({
      slug,
      status: 'active',
      'settings.visibility': 'public',
    }).lean();
  }

  async search(
    query: DiscoveryQuery,
    now = new Date(),
  ): Promise<PaginatedResult<PublicEventSummary>> {
    const [categoryIds, organizer] = await Promise.all([
      query.category ? this.categories.resolveFilter(query.category) : Promise.resolve(undefined),
      query.organizer ? this.activePublicOrganizer(query.organizer) : Promise.resolve(undefined),
    ]);
    const built = buildDiscoveryQuery(
      query,
      {
        ...(categoryIds !== undefined && { categoryIds }),
        ...(query.organizer !== undefined && { organizationId: organizer?._id ?? null }),
      },
      now,
    );
    if (built.empty) return { items: [], pagination: paginationMeta(built.page, built.limit, 0) };

    // Exclude suspended organizers unless the filter already pins one (active) organizer.
    const filter = { ...built.filter };
    if (!query.organizer) {
      const base = await this.publicEvents.baseFilter(now);
      if (base.organizationId) filter.organizationId = base.organizationId;
    }

    const [items, total] = await Promise.all([
      this.publicEvents.find(filter, built.sort, built.limit, built.skip, built.projection ?? {}),
      EventModel.countDocuments(filter, { limit: MAX_COUNT }),
    ]);
    return { items, pagination: paginationMeta(built.page, built.limit, total) };
  }

  /**
   * The public event page. Published events (public or unlisted: unlisted means
   * "not in search", not "secret") and cancelled ones (so ticket holders can
   * read why). Drafts and archived events are not found.
   */
  async detail(slug: string, now = new Date()): Promise<PublicEventDetail> {
    const event = (await EventModel.findOne({
      slug,
      status: { $in: ['published', 'cancelled'] },
      'moderation.suspendedAt': null,
    }).lean()) as LeanEvent | null;
    if (!event || !event.startsAt || !event.endsAt || !event.location) throw eventNotFound();
    const org = await OrganizationModel.findOne({
      _id: event.organizationId,
      status: 'active',
    }).lean();
    if (!org) throw eventNotFound();

    const [summary] = await this.publicEvents.toSummaries([event]);
    if (!summary) throw eventNotFound();
    const subcategory = event.subcategoryId
      ? await CategoryModel.findById(event.subcategoryId).select('name slug').lean()
      : null;
    const ticketDocs = await this.tickets.listForEvent(event._id);
    const tickets = ticketDocs
      .filter((t) => t.status === 'active' && t.visibility === 'visible')
      .map((t) => this.tickets.serializePublic(t, event, now));

    return {
      ...summary,
      description: event.description ?? null,
      tags: event.tags ?? [],
      subcategory: subcategory ? { name: subcategory.name, slug: subcategory.slug } : null,
      coverImage: this.events.imageDto(event.coverImage),
      gallery: (event.gallery ?? []).map((image) => this.events.imageDto(image)!),
      location: serializeLocation(event.location as never)!,
      policies: {
        ageLimit: event.policies?.ageLimit ?? null,
        refundPolicyText: event.policies?.refundPolicyText ?? null,
        additionalInfo: event.policies?.additionalInfo ?? null,
        refundRules: refundRulesOf(event.policies?.refundRules),
      },
      status: event.status as 'published' | 'cancelled',
      cancellationReason: event.cancellation?.reason ?? null,
      ended: event.endsAt <= now,
      tickets,
      organizer: {
        ...summary.organizer,
        description: org.settings?.visibility === 'public' ? (org.description ?? null) : null,
      },
      available: summary.available && event.status === 'published' && event.endsAt > now,
    };
  }

  /** Public organizer profile: approved public fields plus upcoming published events. */
  async organizer(slug: string, limit = 12, now = new Date()): Promise<OrganizerProfile> {
    const org = await this.activePublicOrganizer(slug);
    if (!org) throw organizerNotFound();
    const filter = { ...(await this.publicEvents.baseFilter(now)), organizationId: org._id };
    const [upcomingEvents, upcomingCount] = await Promise.all([
      this.publicEvents.find(filter, { startsAt: 1, _id: 1 }, limit),
      EventModel.countDocuments(filter, { limit: MAX_COUNT }),
    ]);
    return {
      organization: toPublicOrganization(org, this.publicEvents.cloudName),
      upcomingEvents,
      upcomingCount,
    };
  }
}
