import type { PublicEventSummary, PublicOrganizerRef } from '@eventra/shared';
import type { Types } from 'mongoose';

import { buildImageUrl, type MediaService } from '../../infrastructure/media/cloudinary.js';
import { CategoryModel } from '../catalog/category.model.js';
import { EventModel } from '../events/event.model.js';
import type { LeanEvent } from '../events/events.service.js';
import { publicEligibility } from '../discovery/discovery.js';
import { OrganizationModel } from '../organizations/organization.model.js';

/** Fields a public listing needs; nothing internal is ever loaded for public responses. */
export const PUBLIC_SUMMARY_PROJECTION = {
  organizationId: 1,
  slug: 1,
  title: 1,
  summary: 1,
  coverImage: 1,
  startsAt: 1,
  endsAt: 1,
  timezone: 1,
  categoryId: 1,
  location: 1,
  pricing: 1,
  isFeatured: 1,
} as const;

type SummaryDoc = Pick<
  LeanEvent,
  | '_id'
  | 'organizationId'
  | 'slug'
  | 'title'
  | 'summary'
  | 'coverImage'
  | 'startsAt'
  | 'endsAt'
  | 'timezone'
  | 'categoryId'
  | 'location'
  | 'pricing'
  | 'isFeatured'
>;

interface OrgRef {
  name: string;
  slug: string;
  logo?: { provider: 'cloudinary'; publicId: string; version?: number | null } | null;
  verification?: { status?: string | null } | null;
  settings?: { visibility?: string | null } | null;
}

/**
 * Turns public event documents into `PublicEventSummary` cards, batch-loading
 * categories and organizers (one query each, never per event).
 */
export class PublicEventsService {
  constructor(private readonly media: MediaService) {}

  get cloudName(): string | undefined {
    return this.media.cloudName;
  }

  /**
   * The base filter for anything public: published + public + not ended, and
   * never events of suspended organizations.
   */
  async baseFilter(now = new Date()): Promise<Record<string, unknown>> {
    const suspended = await OrganizationModel.find({ status: 'suspended' })
      .select('_id')
      .limit(10_000)
      .lean();
    const filter = publicEligibility(now);
    if (suspended.length > 0) filter.organizationId = { $nin: suspended.map((org) => org._id) };
    return filter;
  }

  organizerRef(org: OrgRef): PublicOrganizerRef {
    return {
      name: org.name,
      slug: org.settings?.visibility === 'private' ? null : org.slug,
      logoUrl: buildImageUrl(
        this.media.cloudName,
        org.logo ?? null,
        'c_fill,w_128,h_128,f_auto,q_auto',
      ),
      verified: org.verification?.status === 'verified',
    };
  }

  async toSummaries(docs: readonly SummaryDoc[]): Promise<PublicEventSummary[]> {
    if (docs.length === 0) return [];
    const categoryIds = [...new Set(docs.map((d) => d.categoryId?.toString()).filter(Boolean))];
    const orgIds = [...new Set(docs.map((d) => d.organizationId.toString()))];
    const [categories, orgs] = await Promise.all([
      CategoryModel.find({ _id: { $in: categoryIds } })
        .select('name slug')
        .lean(),
      OrganizationModel.find({ _id: { $in: orgIds } })
        .select('name slug logo verification.status settings.visibility')
        .lean(),
    ]);
    const categoryById = new Map(categories.map((c) => [c._id.toString(), c]));
    const orgById = new Map(orgs.map((o) => [o._id.toString(), o]));

    return docs.flatMap((doc) => {
      const org = orgById.get(doc.organizationId.toString());
      if (!org || !doc.startsAt || !doc.endsAt || !doc.location) return [];
      const category = doc.categoryId ? categoryById.get(doc.categoryId.toString()) : undefined;
      return [
        {
          id: doc._id.toString(),
          slug: doc.slug,
          title: doc.title,
          summary: doc.summary ?? null,
          coverImageUrl: buildImageUrl(
            this.media.cloudName,
            doc.coverImage,
            'c_fill,w_960,h_600,g_auto,f_auto,q_auto',
          ),
          startsAt: doc.startsAt.toISOString(),
          endsAt: doc.endsAt.toISOString(),
          timezone: doc.timezone,
          category: category ? { name: category.name, slug: category.slug } : null,
          locationType: doc.location.type,
          city: doc.location.city ?? null,
          venueName: doc.location.venueName ?? null,
          priceFrom: doc.pricing?.minPrice ?? null,
          priceTo: doc.pricing?.maxPrice ?? null,
          currency: doc.pricing?.currency ?? 'INR',
          available: doc.pricing?.available ?? false,
          isFeatured: doc.isFeatured,
          organizer: this.organizerRef(org),
        },
      ];
    });
  }

  /** Runs a bounded public query and serializes the result. */
  async find(
    filter: Record<string, unknown>,
    sort: Record<string, 1 | -1 | { $meta: 'textScore' }>,
    limit: number,
    skip = 0,
    projection: Record<string, unknown> = {},
  ): Promise<PublicEventSummary[]> {
    const docs = await EventModel.find(filter, { ...PUBLIC_SUMMARY_PROJECTION, ...projection })
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .lean();
    return this.toSummaries(docs as unknown as SummaryDoc[]);
  }

  async findIds(ids: readonly Types.ObjectId[]): Promise<PublicEventSummary[]> {
    const filter = { ...(await this.baseFilter()), _id: { $in: ids } };
    const summaries = await this.find(filter, { startsAt: 1 }, ids.length);
    const order = new Map(ids.map((id, index) => [id.toString(), index]));
    return summaries.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  }
}
