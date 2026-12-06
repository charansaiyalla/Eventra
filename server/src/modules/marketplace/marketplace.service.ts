import type {
  MarketplaceCity,
  MarketplaceHome,
  OrganizerHighlight,
  PublicEventSummary,
} from '@eventra/shared';
import type { Types } from 'mongoose';

import { AppError } from '../../utils/app-error.js';
import { toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import { EventModel } from '../events/event.model.js';
import { OrganizationModel } from '../organizations/organization.model.js';

import type { PublicEventsService } from './public-events.service.js';

const MAX_CITIES = 24;
const MAX_ORGANIZERS = 12;

/**
 * Public marketplace feeds (homepage). Every query starts from
 * `PublicEventsService.baseFilter` (published, public, not ended, organizer not
 * suspended), is limited, and is served by an index on (status, visibility, …).
 */
export class MarketplaceService {
  constructor(
    private readonly publicEvents: PublicEventsService,
    private readonly audit: AuditService,
  ) {}

  async featured(limit = 6, now = new Date()): Promise<PublicEventSummary[]> {
    const filter = { ...(await this.publicEvents.baseFilter(now)), isFeatured: true };
    return this.publicEvents.find(filter, { startsAt: 1, _id: 1 }, limit);
  }

  async upcoming(
    limit = 12,
    now = new Date(),
    filters: { cityKey?: string | undefined; categoryIds?: Types.ObjectId[] | undefined } = {},
  ): Promise<PublicEventSummary[]> {
    const filter = await this.publicEvents.baseFilter(now);
    if (filters.cityKey) filter['location.cityKey'] = filters.cityKey;
    if (filters.categoryIds) {
      if (filters.categoryIds.length === 0) return [];
      filter.categoryIds = { $in: filters.categoryIds };
    }
    return this.publicEvents.find(filter, { startsAt: 1, _id: 1 }, limit);
  }

  /** Popularity (tickets sold ×3 + wishlist saves), then soonest first. */
  async trending(limit = 8, now = new Date()): Promise<PublicEventSummary[]> {
    const filter = { ...(await this.publicEvents.baseFilter(now)), 'stats.popularity': { $gt: 0 } };
    return this.publicEvents.find(filter, { 'stats.popularity': -1, startsAt: 1, _id: 1 }, limit);
  }

  /** Cities with upcoming public events, most events first. */
  async cities(limit = MAX_CITIES, now = new Date()): Promise<MarketplaceCity[]> {
    const filter = {
      ...(await this.publicEvents.baseFilter(now)),
      'location.cityKey': { $ne: null },
    };
    const rows = await EventModel.aggregate<{
      _id: string;
      city: string;
      countryCode: string | null;
      count: number;
    }>([
      { $match: filter },
      {
        $group: {
          _id: '$location.cityKey',
          city: { $first: '$location.city' },
          countryCode: { $first: '$location.countryCode' },
          count: { $sum: 1 },
        },
      },
      { $sort: { count: -1, _id: 1 } },
      { $limit: Math.min(limit, MAX_CITIES) },
    ]);
    return rows.map((row) => ({
      city: row.city,
      cityKey: row._id,
      countryCode: row.countryCode,
      eventCount: row.count,
    }));
  }

  /** Public organizers with the most upcoming events (verified first). */
  async organizers(limit = 6, now = new Date()): Promise<OrganizerHighlight[]> {
    const filter = await this.publicEvents.baseFilter(now);
    const rows = await EventModel.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: filter },
      { $group: { _id: '$organizationId', count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
      { $limit: MAX_ORGANIZERS * 2 },
    ]);
    const orgs = await OrganizationModel.find({
      _id: { $in: rows.map((r) => r._id) },
      status: 'active',
      'settings.visibility': 'public',
    })
      .select('name slug logo verification.status settings.visibility')
      .lean();
    const byId = new Map(orgs.map((o) => [o._id.toString(), o]));
    return rows
      .flatMap((row) => {
        const org = byId.get(row._id.toString());
        return org ? [{ ...this.publicEvents.organizerRef(org), upcomingEvents: row.count }] : [];
      })
      .sort(
        (a, b) => Number(b.verified) - Number(a.verified) || b.upcomingEvents - a.upcomingEvents,
      )
      .slice(0, Math.min(limit, MAX_ORGANIZERS));
  }

  /** Everything the homepage needs in one round trip. */
  async home(now = new Date()): Promise<MarketplaceHome> {
    const [featured, trending, upcoming, cities, organizers] = await Promise.all([
      this.featured(6, now),
      this.trending(8, now),
      this.upcoming(12, now),
      this.cities(12, now),
      this.organizers(6, now),
    ]);
    return { featured, trending, upcoming, cities, organizers };
  }

  /** Platform administrators curate the featured row. */
  async setFeatured(
    actorId: string,
    eventId: string,
    isFeatured: boolean,
    context: RequestContext,
  ) {
    const notFound = () => AppError.notFound('Event not found', 'EVENT_NOT_FOUND');
    const id = toObjectId(eventId, notFound);
    const filter: Record<string, unknown> = { _id: id };
    // Only published events can be featured; un-featuring always works.
    if (isFeatured) filter.status = 'published';
    const updated = await EventModel.findOneAndUpdate(
      filter,
      { $set: { isFeatured } },
      { returnDocument: 'after' },
    )
      .select('isFeatured status')
      .lean();
    if (!updated) {
      if (await EventModel.exists({ _id: id })) {
        throw AppError.conflict('Only published events can be featured', 'EVENT_NOT_PUBLISHED');
      }
      throw notFound();
    }
    await this.audit.record({
      action: isFeatured ? 'event.featured' : 'event.unfeatured',
      actorUserId: actorId,
      target: { type: 'event', id: eventId },
      context,
    });
    return { id: eventId, isFeatured: updated.isFeatured };
  }
}
