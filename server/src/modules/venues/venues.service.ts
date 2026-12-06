import type { EventLocation, PaginationMeta, Venue as VenueDto } from '@eventra/shared';
import { Types } from 'mongoose';

import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { escapeRegex, isDuplicateKey, paginationMeta, toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import { EventModel } from '../events/event.model.js';
import { normalizeLocation, serializeLocation, toStoredLocation } from '../locations/location.js';

import { VenueModel, type Venue } from './venue.model.js';
import type { CreateVenueInput, ListVenuesQuery, UpdateVenueInput } from './venues.schemas.js';

const MAX_VENUES_PER_ORGANIZATION = 500;
const notFound = () => AppError.notFound('Venue not found', 'VENUE_NOT_FOUND');

type LeanVenue = Venue & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };

export class VenuesService {
  constructor(private readonly audit: AuditService) {}

  serialize(venue: LeanVenue): VenueDto {
    return {
      id: venue._id.toString(),
      organizationId: venue.organizationId.toString(),
      name: venue.name,
      description: venue.description ?? null,
      location: serializeLocation(venue.location as never)!,
      capacity: venue.capacity ?? null,
      facilities: venue.facilities ?? [],
      contact: {
        name: venue.contact?.name ?? null,
        email: venue.contact?.email ?? null,
        phone: venue.contact?.phone ?? null,
      },
      isActive: venue.isActive,
      createdAt: venue.createdAt.toISOString(),
      updatedAt: venue.updatedAt.toISOString(),
    };
  }

  /** Tenant-scoped load: another organization's venue is "not found". */
  private async load(organizationId: string, venueId: string): Promise<LeanVenue> {
    const venue = await VenueModel.findOne({
      _id: toObjectId(venueId, notFound),
      organizationId,
    }).lean();
    if (!venue) throw notFound();
    return venue;
  }

  async list(
    org: OrganizationContext,
    query: ListVenuesQuery,
  ): Promise<{ items: VenueDto[]; pagination: PaginationMeta }> {
    const filter: Record<string, unknown> = {
      organizationId: new Types.ObjectId(org.organizationId),
    };
    if (query.active !== undefined) filter.isActive = query.active;
    if (query.q) filter.name = { $regex: escapeRegex(query.q), $options: 'i' };
    const [items, total] = await Promise.all([
      VenueModel.find(filter)
        .sort({ name: 1, _id: 1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      VenueModel.countDocuments(filter),
    ]);
    return {
      items: items.map((venue) => this.serialize(venue as LeanVenue)),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }

  async get(org: OrganizationContext, venueId: string): Promise<VenueDto> {
    return this.serialize(await this.load(org.organizationId, venueId));
  }

  private translate(err: unknown): never {
    if (isDuplicateKey(err, 'org_name_unique')) {
      throw AppError.conflict('You already have a venue with this name', 'VENUE_NAME_TAKEN');
    }
    throw err;
  }

  async create(
    org: OrganizationContext,
    userId: string,
    input: CreateVenueInput,
    context: RequestContext,
  ): Promise<VenueDto> {
    if (
      (await VenueModel.countDocuments({ organizationId: org.organizationId })) >=
      MAX_VENUES_PER_ORGANIZATION
    ) {
      throw AppError.conflict('The venue limit has been reached', 'VENUE_LIMIT_REACHED');
    }
    try {
      const venue = await VenueModel.create({
        organizationId: org.organizationId,
        name: input.name,
        description: input.description ?? null,
        location: toStoredLocation({ ...normalizeLocation(input.location), venueId: null }),
        capacity: input.capacity ?? null,
        facilities: input.facilities ?? [],
        contact: input.contact ?? {},
        createdBy: userId,
        updatedBy: userId,
      });
      await this.audit.record({
        action: 'venue.created',
        actorUserId: userId,
        organizationId: org.organizationId,
        target: { type: 'venue', id: venue._id.toString() },
        context,
      });
      return this.serialize(venue.toObject());
    } catch (err) {
      this.translate(err);
    }
  }

  async update(
    org: OrganizationContext,
    userId: string,
    venueId: string,
    input: UpdateVenueInput,
    context: RequestContext,
  ): Promise<VenueDto> {
    await this.load(org.organizationId, venueId);
    const set: Record<string, unknown> = { updatedBy: new Types.ObjectId(userId) };
    if (input.name !== undefined) set.name = input.name;
    if (input.description !== undefined) set.description = input.description;
    if (input.capacity !== undefined) set.capacity = input.capacity;
    if (input.facilities !== undefined) set.facilities = input.facilities;
    if (input.location !== undefined) {
      set.location = toStoredLocation({ ...normalizeLocation(input.location), venueId: null });
    }
    if (input.contact) {
      for (const [key, value] of Object.entries(input.contact)) {
        if (value !== undefined) set[`contact.${key}`] = value;
      }
    }
    try {
      const venue = await VenueModel.findOneAndUpdate(
        { _id: new Types.ObjectId(venueId), organizationId: org.organizationId },
        { $set: set },
        { returnDocument: 'after' },
      ).lean();
      if (!venue) throw notFound();
      await this.audit.record({
        action: 'venue.updated',
        actorUserId: userId,
        organizationId: org.organizationId,
        target: { type: 'venue', id: venueId },
        metadata: { fields: Object.keys(input) },
        context,
      });
      return this.serialize(venue);
    } catch (err) {
      this.translate(err);
    }
  }

  /** Inactive venues can't be chosen for events; events already using them keep their address snapshot. */
  async setActive(
    org: OrganizationContext,
    userId: string,
    venueId: string,
    isActive: boolean,
    context: RequestContext,
  ) {
    const venue = await VenueModel.findOneAndUpdate(
      { _id: toObjectId(venueId, notFound), organizationId: org.organizationId },
      { $set: { isActive, updatedBy: new Types.ObjectId(userId) } },
      { returnDocument: 'after' },
    ).lean();
    if (!venue) throw notFound();
    await this.audit.record({
      action: isActive ? 'venue.activated' : 'venue.deactivated',
      actorUserId: userId,
      organizationId: org.organizationId,
      target: { type: 'venue', id: venueId },
      context,
    });
    return this.serialize(venue);
  }

  /** Deletes a venue no event references; otherwise deactivate it. */
  async remove(
    org: OrganizationContext,
    userId: string,
    venueId: string,
    context: RequestContext,
  ): Promise<void> {
    const venue = await this.load(org.organizationId, venueId);
    const used = await EventModel.exists({
      organizationId: org.organizationId,
      'location.venueId': venue._id,
    });
    if (used) {
      throw AppError.conflict('Events use this venue. Deactivate it instead.', 'VENUE_IN_USE');
    }
    await VenueModel.deleteOne({ _id: venue._id, organizationId: org.organizationId });
    await this.audit.record({
      action: 'venue.deleted',
      actorUserId: userId,
      organizationId: org.organizationId,
      target: { type: 'venue', id: venueId },
      context,
    });
  }

  /**
   * For event locations that reference a venue: the venue must be an ACTIVE
   * venue of the SAME organization. Returns the venue's address as the
   * event's location snapshot (keeping the event's type and online platform).
   */
  async resolveForEvent(
    organizationId: string,
    venueId: string,
    requested: Pick<EventLocation, 'type' | 'onlinePlatform'>,
  ): Promise<EventLocation> {
    const venue = await this.load(organizationId, venueId);
    if (!venue.isActive) {
      throw AppError.badRequest('This venue is inactive', 'VENUE_INACTIVE');
    }
    const location = serializeLocation(venue.location as never)!;
    return {
      ...location,
      type: requested.type,
      venueId: venue._id.toString(),
      venueName: venue.name,
      onlinePlatform: requested.type === 'offline' ? null : requested.onlinePlatform,
    };
  }
}
