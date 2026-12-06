import { TICKET_LIMITS, type PublicTicketType, type TicketType } from '@eventra/shared';
import { Types } from 'mongoose';

import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { isDuplicateKey, toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import { EventModel } from '../events/event.model.js';
import type { EventsService, LeanEvent } from '../events/events.service.js';

import { saleState, type SaleEventFacts } from './sale-window.js';
import { TicketTypeModel, type TicketTypeRecord } from './ticket-type.model.js';
import type { CreateTicketInput, UpdateTicketInput } from './tickets.schemas.js';

export type LeanTicket = TicketTypeRecord & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

/** Other modules may veto deleting a ticket type (e.g. reservations or bookings reference it). */
export type TicketDeletionBlocker = (ticketTypeId: Types.ObjectId) => Promise<string | null>;

const notFound = () => AppError.notFound('Ticket type not found', 'TICKET_TYPE_NOT_FOUND');

function iso(date: Date | null | undefined): string | null {
  return date ? date.toISOString() : null;
}

export class TicketsService {
  private readonly deletionBlockers: TicketDeletionBlocker[] = [];

  constructor(
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {
    // Publishing needs something to sell.
    events.registerPublishCheck(async (event) => {
      const sellable = await TicketTypeModel.exists({
        eventId: event._id,
        status: 'active',
        visibility: 'visible',
      });
      return sellable ? [] : [{ field: 'tickets', message: 'Add at least one active ticket type' }];
    });
    // Publishing / unpublishing / cancelling changes what is purchasable.
    events.registerStatusListener((event) => this.refreshEventPricing(event._id));
    // Once anything was reserved or sold, the event can't go back to draft.
    events.registerUnpublishBlocker(async (event) => {
      const touched = await TicketTypeModel.exists({
        eventId: event._id,
        $or: [{ soldQuantity: { $gt: 0 } }, { reservedQuantity: { $gt: 0 } }],
      });
      return touched ? 'Tickets have been reserved or sold for this event' : null;
    });
  }

  registerDeletionBlocker(blocker: TicketDeletionBlocker): void {
    this.deletionBlockers.push(blocker);
  }

  // --- Serialization ---------------------------------------------------------------------

  serialize(ticket: LeanTicket, event: SaleEventFacts, now = new Date()): TicketType {
    return {
      id: ticket._id.toString(),
      eventId: ticket.eventId.toString(),
      name: ticket.name,
      description: ticket.description ?? null,
      kind: ticket.kind,
      price: ticket.price,
      currency: 'INR',
      capacity: ticket.capacity,
      availableQuantity: ticket.availableQuantity,
      reservedQuantity: ticket.reservedQuantity,
      soldQuantity: ticket.soldQuantity,
      salesStartAt: iso(ticket.salesStartAt),
      salesEndAt: iso(ticket.salesEndAt),
      minPerOrder: ticket.minPerOrder,
      maxPerOrder: ticket.maxPerOrder,
      perCustomerLimit: ticket.perCustomerLimit ?? null,
      visibility: ticket.visibility,
      status: ticket.status,
      displayOrder: ticket.displayOrder,
      saleState: saleState(event, ticket, now),
      createdAt: ticket.createdAt.toISOString(),
      updatedAt: ticket.updatedAt.toISOString(),
      version: ticket.revision,
    };
  }

  serializePublic(ticket: LeanTicket, event: SaleEventFacts, now = new Date()): PublicTicketType {
    return {
      id: ticket._id.toString(),
      name: ticket.name,
      description: ticket.description ?? null,
      kind: ticket.kind,
      price: ticket.price,
      currency: 'INR',
      availableQuantity: ticket.availableQuantity,
      minPerOrder: ticket.minPerOrder,
      maxPerOrder: ticket.maxPerOrder,
      salesStartAt: iso(ticket.salesStartAt),
      salesEndAt: iso(ticket.salesEndAt),
      saleState: saleState(event, ticket, now),
    };
  }

  // --- Queries ---------------------------------------------------------------------------

  async listForEvent(eventId: Types.ObjectId): Promise<LeanTicket[]> {
    return await TicketTypeModel.find({ eventId })
      .sort({ displayOrder: 1, _id: 1 })
      .limit(TICKET_LIMITS.maxTypesPerEvent)
      .lean();
  }

  async list(org: OrganizationContext, eventId: string): Promise<TicketType[]> {
    const event = await this.events.load(org, eventId);
    const now = new Date();
    return (await this.listForEvent(event._id)).map((ticket) => this.serialize(ticket, event, now));
  }

  private async loadTicket(event: LeanEvent, ticketId: string): Promise<LeanTicket> {
    const ticket = await TicketTypeModel.findOne({
      _id: toObjectId(ticketId, notFound),
      eventId: event._id,
      organizationId: event.organizationId,
    }).lean();
    if (!ticket) throw notFound();
    return ticket;
  }

  async get(org: OrganizationContext, eventId: string, ticketId: string): Promise<TicketType> {
    const event = await this.events.load(org, eventId);
    return this.serialize(await this.loadTicket(event, ticketId), event);
  }

  // --- Validation ------------------------------------------------------------------------

  private async loadEditableEvent(org: OrganizationContext, eventId: string): Promise<LeanEvent> {
    const event = await this.events.load(org, eventId);
    if (event.status !== 'draft' && event.status !== 'published') {
      throw AppError.conflict(
        `Tickets of a ${event.status} event can't be changed`,
        'EVENT_READ_ONLY',
      );
    }
    return event;
  }

  private validateRules(
    event: LeanEvent,
    state: {
      salesStartAt: Date | null;
      salesEndAt: Date | null;
      minPerOrder: number;
      maxPerOrder: number;
      perCustomerLimit: number | null;
    },
  ): void {
    const issues: { path: string; message: string }[] = [];
    if (state.minPerOrder > state.maxPerOrder) {
      issues.push({ path: 'minPerOrder', message: 'Minimum per order exceeds the maximum' });
    }
    if (state.perCustomerLimit !== null && state.perCustomerLimit < state.minPerOrder) {
      issues.push({
        path: 'perCustomerLimit',
        message: 'Per-customer limit is below the minimum per order',
      });
    }
    if (state.salesStartAt && state.salesEndAt && state.salesEndAt <= state.salesStartAt) {
      issues.push({ path: 'salesEndAt', message: 'Sales must end after they start' });
    }
    if (state.salesEndAt && event.endsAt && state.salesEndAt > event.endsAt) {
      issues.push({
        path: 'salesEndAt',
        message: 'Ticket sales must end by the time the event ends',
      });
    }
    if (state.salesStartAt && event.endsAt && state.salesStartAt >= event.endsAt) {
      issues.push({
        path: 'salesStartAt',
        message: 'Ticket sales must start before the event ends',
      });
    }
    if (issues.length > 0) {
      throw new AppError({
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        message: issues[0]!.message,
        details: issues.map((issue) => ({ location: 'body', code: 'custom', ...issue })),
      });
    }
  }

  private translate(err: unknown): never {
    if (isDuplicateKey(err, 'event_name_unique')) {
      throw AppError.conflict(
        'This event already has a ticket type with that name',
        'TICKET_NAME_TAKEN',
      );
    }
    throw err;
  }

  // --- Commands ---------------------------------------------------------------------------

  async create(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    input: CreateTicketInput,
    context: RequestContext,
  ): Promise<TicketType> {
    const event = await this.loadEditableEvent(org, eventId);
    const count = await TicketTypeModel.countDocuments({ eventId: event._id });
    if (count >= TICKET_LIMITS.maxTypesPerEvent) {
      throw AppError.conflict(
        `An event can have at most ${TICKET_LIMITS.maxTypesPerEvent} ticket types`,
        'TICKET_LIMIT_REACHED',
      );
    }
    const state = {
      salesStartAt: input.salesStartAt ?? null,
      salesEndAt: input.salesEndAt ?? null,
      minPerOrder: input.minPerOrder ?? 1,
      maxPerOrder: input.maxPerOrder ?? Math.min(10, TICKET_LIMITS.maxPerOrder),
      perCustomerLimit: input.perCustomerLimit ?? null,
    };
    this.validateRules(event, state);
    try {
      const ticket = await TicketTypeModel.create({
        eventId: event._id,
        organizationId: event.organizationId,
        name: input.name,
        description: input.description ?? null,
        kind: input.kind ?? 'general',
        price: input.price,
        capacity: input.capacity,
        availableQuantity: input.capacity,
        reservedQuantity: 0,
        soldQuantity: 0,
        ...state,
        visibility: input.visibility ?? 'visible',
        status: 'active',
        displayOrder: count,
        createdBy: userId,
        updatedBy: userId,
      });
      await this.audit.record({
        action: 'ticket.created',
        actorUserId: userId,
        organizationId: org.organizationId,
        target: { type: 'ticket_type', id: ticket._id.toString() },
        metadata: { eventId, price: input.price, capacity: input.capacity },
        context,
      });
      await this.refreshEventPricing(event._id);
      return this.serialize(ticket.toObject(), event);
    } catch (err) {
      this.translate(err);
    }
  }

  /**
   * Updates a ticket type. Capacity changes are a single conditional update:
   * it applies only if capacity is still what we read and the new capacity
   * covers reserved + sold, and it moves `availableQuantity` by the same delta,
   * so concurrent reservations can never be overwritten or oversold.
   */
  async update(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    ticketId: string,
    input: UpdateTicketInput,
    context: RequestContext,
  ): Promise<TicketType> {
    const event = await this.loadEditableEvent(org, eventId);
    const ticket = await this.loadTicket(event, ticketId);
    if (input.expectedVersion !== undefined && input.expectedVersion !== ticket.revision) {
      throw AppError.conflict(
        'This ticket type was changed by someone else. Reload and try again.',
        'TICKET_CHANGED',
      );
    }
    const next = {
      salesStartAt:
        input.salesStartAt === undefined ? (ticket.salesStartAt ?? null) : input.salesStartAt,
      salesEndAt: input.salesEndAt === undefined ? (ticket.salesEndAt ?? null) : input.salesEndAt,
      minPerOrder: input.minPerOrder ?? ticket.minPerOrder,
      maxPerOrder: input.maxPerOrder ?? ticket.maxPerOrder,
      perCustomerLimit:
        input.perCustomerLimit === undefined
          ? (ticket.perCustomerLimit ?? null)
          : input.perCustomerLimit,
    };
    this.validateRules(event, next);

    const set: Record<string, unknown> = { ...next, updatedBy: new Types.ObjectId(userId) };
    for (const key of ['name', 'description', 'kind', 'price', 'visibility'] as const) {
      if (input[key] !== undefined) set[key] = input[key];
    }
    const filter: Record<string, unknown> = { _id: ticket._id, eventId: event._id };
    const inc: Record<string, number> = { revision: 1 };
    if (input.expectedVersion !== undefined) filter.revision = input.expectedVersion;

    if (input.capacity !== undefined && input.capacity !== ticket.capacity) {
      const delta = input.capacity - ticket.capacity;
      filter.capacity = ticket.capacity;
      // New capacity must cover everything already reserved or sold, and
      // available may not go negative (equivalent, checked atomically).
      filter.availableQuantity = { $gte: Math.max(0, -delta) };
      set.capacity = input.capacity;
      inc.availableQuantity = delta;
    }

    let updated: LeanTicket | null;
    try {
      updated = await TicketTypeModel.findOneAndUpdate(
        filter,
        { $set: set, $inc: inc },
        { returnDocument: 'after' },
      ).lean();
    } catch (err) {
      this.translate(err);
    }
    if (!updated) {
      const fresh = await TicketTypeModel.findById(ticket._id).lean();
      if (
        fresh &&
        input.capacity !== undefined &&
        input.capacity < fresh.reservedQuantity + fresh.soldQuantity
      ) {
        throw new AppError({
          statusCode: 409,
          code: 'CAPACITY_BELOW_COMMITTED',
          message: `Capacity can't go below ${fresh.reservedQuantity + fresh.soldQuantity} (reserved + sold)`,
          details: { reserved: fresh.reservedQuantity, sold: fresh.soldQuantity },
        });
      }
      throw AppError.conflict(
        'Inventory changed meanwhile. Reload and try again.',
        'TICKET_CHANGED',
      );
    }

    const priceChanged = input.price !== undefined && input.price !== ticket.price;
    await this.audit.record({
      action: 'ticket.updated',
      actorUserId: userId,
      organizationId: org.organizationId,
      target: { type: 'ticket_type', id: ticketId },
      metadata: {
        eventId,
        fields: Object.keys(input).filter((key) => key !== 'expectedVersion'),
        ...(priceChanged && { price: { from: ticket.price, to: input.price } }),
        ...(input.capacity !== undefined && {
          capacity: { from: ticket.capacity, to: input.capacity },
        }),
        afterSales: ticket.soldQuantity + ticket.reservedQuantity > 0,
      },
      context,
    });
    await this.refreshEventPricing(event._id);
    return this.serialize(updated, event);
  }

  async setStatus(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    ticketId: string,
    status: 'active' | 'inactive',
    context: RequestContext,
  ): Promise<TicketType> {
    const event = await this.loadEditableEvent(org, eventId);
    const ticket = await this.loadTicket(event, ticketId);
    if (status === 'inactive' && event.status === 'published') {
      const others = await TicketTypeModel.exists({
        eventId: event._id,
        _id: { $ne: ticket._id },
        status: 'active',
        visibility: 'visible',
      });
      if (!others) {
        throw AppError.conflict(
          'A published event needs at least one active ticket type',
          'LAST_ACTIVE_TICKET',
        );
      }
    }
    const updated = (await TicketTypeModel.findOneAndUpdate(
      { _id: ticket._id, eventId: event._id },
      { $set: { status, updatedBy: new Types.ObjectId(userId) }, $inc: { revision: 1 } },
      { returnDocument: 'after' },
    ).lean()) as LeanTicket;
    await this.audit.record({
      action: status === 'active' ? 'ticket.activated' : 'ticket.deactivated',
      actorUserId: userId,
      organizationId: org.organizationId,
      target: { type: 'ticket_type', id: ticketId },
      metadata: { eventId },
      context,
    });
    await this.refreshEventPricing(event._id);
    return this.serialize(updated, event);
  }

  async reorder(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    ids: readonly string[],
    context: RequestContext,
  ): Promise<TicketType[]> {
    const event = await this.loadEditableEvent(org, eventId);
    const current = await this.listForEvent(event._id);
    const known = new Set(current.map((t) => t._id.toString()));
    if (
      ids.length !== known.size ||
      new Set(ids).size !== ids.length ||
      !ids.every((id) => known.has(id))
    ) {
      throw AppError.badRequest('Send every ticket type id exactly once', 'INVALID_ORDER');
    }
    await TicketTypeModel.bulkWrite(
      ids.map((id, index) => ({
        updateOne: {
          filter: { _id: new Types.ObjectId(id), eventId: event._id },
          update: { $set: { displayOrder: index, updatedBy: new Types.ObjectId(userId) } },
        },
      })),
    );
    await this.audit.record({
      action: 'ticket.reordered',
      actorUserId: userId,
      organizationId: org.organizationId,
      target: { type: 'event', id: eventId },
      context,
    });
    return this.list(org, eventId);
  }

  /** Deletes a ticket type nothing was ever reserved or sold for; otherwise deactivate it. */
  async remove(
    org: OrganizationContext,
    userId: string,
    eventId: string,
    ticketId: string,
    context: RequestContext,
  ) {
    const event = await this.loadEditableEvent(org, eventId);
    const ticket = await this.loadTicket(event, ticketId);
    for (const blocker of this.deletionBlockers) {
      const reason = await blocker(ticket._id);
      if (reason)
        throw AppError.conflict(`${reason}. Deactivate it instead.`, 'TICKET_TYPE_IN_USE');
    }
    if (event.status === 'published') {
      const others = await TicketTypeModel.exists({
        eventId: event._id,
        _id: { $ne: ticket._id },
        status: 'active',
        visibility: 'visible',
      });
      if (!others) {
        throw AppError.conflict(
          'A published event needs at least one active ticket type',
          'LAST_ACTIVE_TICKET',
        );
      }
    }
    // Conditional on untouched inventory, so a reservation racing this delete wins.
    const result = await TicketTypeModel.deleteOne({
      _id: ticket._id,
      eventId: event._id,
      reservedQuantity: 0,
      soldQuantity: 0,
    });
    if (result.deletedCount === 0) {
      throw AppError.conflict(
        'Tickets of this type were reserved or sold. Deactivate it instead.',
        'TICKET_TYPE_IN_USE',
      );
    }
    await this.audit.record({
      action: 'ticket.deleted',
      actorUserId: userId,
      organizationId: org.organizationId,
      target: { type: 'ticket_type', id: ticketId },
      metadata: { eventId, name: ticket.name },
      context,
    });
    await this.refreshEventPricing(event._id);
  }

  /**
   * Recomputes the event's denormalized pricing summary used by discovery:
   * cheapest / dearest active visible ticket and whether anything is on sale.
   * Idempotent; called after ticket and inventory changes and by a periodic
   * sweep (sales windows open and close with time).
   */
  async refreshEventPricing(eventId: Types.ObjectId, now = new Date()): Promise<void> {
    const event = await EventModel.findById(eventId)
      .select('status endsAt salesStartAt salesEndAt')
      .lean();
    if (!event) return;
    const tickets = await TicketTypeModel.find({ eventId, status: 'active', visibility: 'visible' })
      .select('price availableQuantity status visibility salesStartAt salesEndAt')
      .lean();
    const prices = tickets.map((t) => t.price);
    const available = tickets.some((t) => saleState(event, t, now) === 'on_sale');
    await EventModel.updateOne(
      { _id: eventId },
      {
        $set: {
          'pricing.minPrice': prices.length ? Math.min(...prices) : null,
          'pricing.maxPrice': prices.length ? Math.max(...prices) : null,
          'pricing.available': event.status === 'published' && available,
        },
      },
    );
  }

  /** Periodic sweep: refreshes pricing of published, not-yet-ended events (bounded batch). */
  async refreshPublishedPricing(now = new Date(), limit = 500): Promise<number> {
    const events = await EventModel.find({
      status: 'published',
      endsAt: { $gt: new Date(now.getTime() - 86_400_000) },
    })
      .select('_id')
      .sort({ startsAt: 1 })
      .limit(limit)
      .lean();
    for (const event of events) await this.refreshEventPricing(event._id, now);
    return events.length;
  }
}
