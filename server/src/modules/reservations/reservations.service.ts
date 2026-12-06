import { randomBytes } from 'node:crypto';

import {
  MAX_RESERVATION_ITEMS,
  type ReservationGroup,
  type ReservationItem,
  type ReservationStatus,
} from '@eventra/shared';
import { Types, type ClientSession } from 'mongoose';
import type { Logger } from 'pino';

import type { CommerceConfig } from '../../config/app.config.js';
import { runInTransaction } from '../../infrastructure/database/transaction.js';
import { buildImageUrl } from '../../infrastructure/media/cloudinary.js';
import { AppError } from '../../utils/app-error.js';
import { isDuplicateKey, toObjectId } from '../../utils/mongo.js';
import { EventModel } from '../events/event.model.js';
import type { EventsService } from '../events/events.service.js';
import type { PublicEventsService } from '../marketplace/public-events.service.js';
import { saleState } from '../tickets/sale-window.js';
import { TicketTypeModel } from '../tickets/ticket-type.model.js';
import type { TicketsService } from '../tickets/tickets.service.js';

import type { ExpiryScheduler } from './expiry-scheduler.js';
import { CustomerQuotaModel, ReservationModel, type Reservation } from './reservation.model.js';

type LeanReservation = Reservation & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };

export interface ReservationRequest {
  items: { ticketTypeId: string; quantity: number }[];
}

const groupNotFound = () => AppError.notFound('Reservation not found', 'RESERVATION_NOT_FOUND');

const SALE_STATE_ERRORS: Record<string, { code: string; message: string }> = {
  event_unavailable: { code: 'EVENT_NOT_ON_SALE', message: 'This event is not on sale' },
  inactive: { code: 'TICKETS_NOT_ON_SALE', message: 'These tickets are not on sale' },
  not_started: {
    code: 'SALES_NOT_STARTED',
    message: 'Sales for these tickets have not started yet',
  },
  ended: { code: 'SALES_ENDED', message: 'Sales for these tickets have ended' },
  sold_out: { code: 'SOLD_OUT', message: 'These tickets are sold out' },
};

function newReference(): string {
  return `RSV-${randomBytes(5).toString('hex').toUpperCase()}`;
}

/** Group status from its items: active wins, then confirmed, then expired; otherwise cancelled. */
function groupStatus(items: { status: string }[]): ReservationStatus {
  if (items.some((i) => i.status === 'active')) return 'active';
  if (items.every((i) => i.status === 'confirmed')) return 'confirmed';
  if (items.every((i) => i.status === 'expired')) return 'expired';
  return items.some((i) => i.status === 'confirmed') ? 'confirmed' : 'cancelled';
}

/**
 * Atomic reservation engine.
 *
 * Creating a hold runs in ONE MongoDB transaction: per ticket type, a
 * conditional `$inc` moves `quantity` from available to reserved only if
 * enough is available (`availableQuantity >= q`), the customer's quota is
 * incremented only if it stays within the per-customer limit, and the
 * reservation documents are inserted. Any failure aborts everything, so
 * inventory is never decremented without a reservation. Whichever transaction
 * commits first wins the last ticket; the others get 409 SOLD_OUT.
 *
 * Releasing (expiry or cancellation) is also one transaction that first flips
 * the reservation from `active` with a conditional update. Only the
 * transaction that performs that flip returns the tickets, so duplicate jobs,
 * retries, a sweep racing a job, or cancel-then-expire can never release twice.
 */
export class ReservationsService {
  constructor(
    private readonly config: CommerceConfig,
    private readonly tickets: TicketsService,
    private readonly publicEvents: PublicEventsService,
    private scheduler: ExpiryScheduler,
    private readonly logger: Logger,
    events: EventsService,
  ) {
    // Cancelled events release every active hold (idempotent).
    events.registerCancellationHandler(async (event) => {
      await this.cancelForEvent(event._id, 'event_cancelled');
    });
    // Ticket types with reservation history can't be deleted.
    tickets.registerDeletionBlocker(async (ticketTypeId) =>
      (await ReservationModel.exists({ ticketTypeId }))
        ? 'Tickets of this type have been reserved'
        : null,
    );
  }

  setScheduler(scheduler: ExpiryScheduler): void {
    this.scheduler = scheduler;
  }

  // --- Creating holds ----------------------------------------------------------------------

  async create(
    userId: string,
    request: ReservationRequest,
    idempotencyKey: string | undefined,
    now = new Date(),
  ): Promise<ReservationGroup> {
    if (idempotencyKey) {
      const existing = await ReservationModel.findOne({ userId, idempotencyKey })
        .select('groupId')
        .lean();
      if (existing) return this.getGroup(userId, existing.groupId.toString(), now);
    }

    const ids = request.items.map((item) => item.ticketTypeId);
    if (request.items.length === 0 || request.items.length > MAX_RESERVATION_ITEMS) {
      throw AppError.badRequest(
        `Choose between 1 and ${MAX_RESERVATION_ITEMS} ticket types`,
        'INVALID_RESERVATION',
      );
    }
    if (new Set(ids).size !== ids.length) {
      throw AppError.badRequest('Each ticket type may appear once', 'INVALID_RESERVATION');
    }

    // Read-side validation (fast feedback). The transaction re-checks what matters.
    const ticketDocs = await TicketTypeModel.find({
      _id: {
        $in: ids.map((id) =>
          toObjectId(id, () => AppError.notFound('Ticket type not found', 'TICKET_TYPE_NOT_FOUND')),
        ),
      },
    }).lean();
    if (ticketDocs.length !== ids.length)
      throw AppError.notFound('Ticket type not found', 'TICKET_TYPE_NOT_FOUND');
    const eventIds = new Set(ticketDocs.map((t) => t.eventId.toString()));
    if (eventIds.size !== 1) {
      throw AppError.badRequest('All tickets must belong to the same event', 'INVALID_RESERVATION');
    }
    const event = await EventModel.findById(ticketDocs[0]!.eventId).lean();
    if (!event) throw AppError.notFound('Event not found', 'EVENT_NOT_FOUND');

    const byId = new Map(ticketDocs.map((t) => [t._id.toString(), t]));
    const lines = request.items.map((item) => {
      const ticket = byId.get(item.ticketTypeId)!;
      const state = saleState(event, ticket, now);
      if (state !== 'on_sale' && !(state === 'sold_out')) {
        const error = SALE_STATE_ERRORS[state]!;
        throw new AppError({
          statusCode: 409,
          code: error.code,
          message: error.message,
          details: { ticketTypeId: item.ticketTypeId },
        });
      }
      if (item.quantity < ticket.minPerOrder || item.quantity > ticket.maxPerOrder) {
        throw new AppError({
          statusCode: 400,
          code: 'INVALID_QUANTITY',
          message: `Choose between ${ticket.minPerOrder} and ${ticket.maxPerOrder} ${ticket.name} tickets`,
          details: {
            ticketTypeId: item.ticketTypeId,
            min: ticket.minPerOrder,
            max: ticket.maxPerOrder,
          },
        });
      }
      return { ticket, quantity: item.quantity };
    });

    // Clear answer for the common case; the partial unique index still decides races.
    const active = await ReservationModel.findOne({ userId, eventId: event._id, activeHold: true })
      .select('groupId expiresAt')
      .lean();
    if (active && active.expiresAt > now) {
      throw new AppError({
        statusCode: 409,
        code: 'ACTIVE_RESERVATION_EXISTS',
        message: 'You already have tickets on hold for this event',
        details: { groupId: active.groupId.toString() },
      });
    }
    // An overdue hold that no job has expired yet: release it first.
    if (active) await this.expireGroup(active.groupId.toString(), now);

    const groupId = new Types.ObjectId();
    const expiresAt = new Date(now.getTime() + this.config.reservationTtlMs);

    try {
      await runInTransaction(async (session) => {
        for (const { ticket, quantity } of lines) {
          await this.takeQuota(
            session,
            userId,
            ticket._id,
            quantity,
            ticket.perCustomerLimit ?? null,
          );
          const taken = await TicketTypeModel.updateOne(
            {
              _id: ticket._id,
              eventId: event._id,
              status: 'active',
              visibility: 'visible',
              availableQuantity: { $gte: quantity },
            },
            { $inc: { availableQuantity: -quantity, reservedQuantity: quantity } },
            { session },
          );
          if (taken.modifiedCount !== 1) {
            throw new AppError({
              statusCode: 409,
              code: 'SOLD_OUT',
              message: `Not enough ${ticket.name} tickets left`,
              details: { ticketTypeId: ticket._id.toString() },
            });
          }
        }
        // The event must still be on sale at commit time (e.g. not cancelled meanwhile).
        const current = await EventModel.findById(event._id)
          .select('status endsAt salesEndAt moderation.suspendedAt')
          .session(session)
          .lean();
        if (
          current?.status !== 'published' ||
          (current.endsAt && current.endsAt <= now) ||
          current.moderation?.suspendedAt
        ) {
          throw new AppError({
            statusCode: 409,
            code: 'EVENT_NOT_ON_SALE',
            message: 'This event is not on sale',
          });
        }
        await ReservationModel.create(
          lines.map(({ ticket, quantity }, index) => ({
            reference: newReference(),
            groupId,
            userId,
            eventId: event._id,
            organizationId: event.organizationId,
            ticketTypeId: ticket._id,
            ticketName: ticket.name,
            quantity,
            unitPrice: ticket.price,
            totalAmount: ticket.price * quantity,
            currency: 'INR',
            status: 'active',
            expiresAt,
            ...(index === 0 && { activeHold: true }),
            ...(index === 0 && idempotencyKey && { idempotencyKey }),
          })),
          { session, ordered: true },
        );
      });
    } catch (err) {
      if (isDuplicateKey(err, 'one_active_hold_per_event')) {
        const active = await ReservationModel.findOne({
          userId,
          eventId: event._id,
          activeHold: true,
        })
          .select('groupId')
          .lean();
        throw new AppError({
          statusCode: 409,
          code: 'ACTIVE_RESERVATION_EXISTS',
          message: 'You already have tickets on hold for this event',
          details: { groupId: active?.groupId.toString() ?? null },
        });
      }
      if (isDuplicateKey(err, 'user_idempotency_unique') && idempotencyKey) {
        const existing = await ReservationModel.findOne({ userId, idempotencyKey })
          .select('groupId')
          .lean();
        if (existing) return this.getGroup(userId, existing.groupId.toString(), now);
      }
      throw err;
    }

    await this.scheduler.schedule(groupId.toString(), expiresAt);
    await this.refreshPricing(event._id);
    return this.getGroup(userId, groupId.toString(), now);
  }

  /** Conditional quota increment: never lets one customer exceed the per-customer limit. */
  private async takeQuota(
    session: ClientSession,
    userId: string,
    ticketTypeId: Types.ObjectId,
    quantity: number,
    limit: number | null,
  ): Promise<void> {
    await CustomerQuotaModel.updateOne(
      { userId, ticketTypeId },
      { $setOnInsert: { userId, ticketTypeId, held: 0 } },
      { upsert: true, session },
    );
    const filter: Record<string, unknown> = { userId, ticketTypeId };
    if (limit !== null) filter.held = { $lte: limit - quantity };
    const updated = await CustomerQuotaModel.updateOne(
      filter,
      { $inc: { held: quantity } },
      { session },
    );
    if (updated.modifiedCount !== 1) {
      throw new AppError({
        statusCode: 409,
        code: 'PER_CUSTOMER_LIMIT',
        message: `You can buy at most ${limit} of these tickets`,
        details: { ticketTypeId: ticketTypeId.toString(), limit },
      });
    }
  }

  // --- Reading -----------------------------------------------------------------------------

  private async loadGroup(groupId: string, userId?: string): Promise<LeanReservation[]> {
    const filter: Record<string, unknown> = { groupId: toObjectId(groupId, groupNotFound) };
    if (userId) filter.userId = new Types.ObjectId(userId);
    const docs = (await ReservationModel.find(filter).sort({ _id: 1 }).lean()) as LeanReservation[];
    if (docs.length === 0) throw groupNotFound();
    return docs;
  }

  /** Owner-only view of a group (other users get 404). Overdue holds are expired on read. */
  async getGroup(userId: string, groupId: string, now = new Date()): Promise<ReservationGroup> {
    let docs = await this.loadGroup(groupId, userId);
    if (docs.some((d) => d.status === 'active' && d.expiresAt <= now)) {
      await this.expireGroup(groupId, now);
      docs = await this.loadGroup(groupId, userId);
    }
    return this.toGroup(docs, now);
  }

  private async toGroup(docs: LeanReservation[], now: Date): Promise<ReservationGroup> {
    const first = docs[0]!;
    const event = await EventModel.findById(first.eventId)
      .select('slug title startsAt timezone location coverImage')
      .lean();
    const items: ReservationItem[] = docs.map((d) => ({
      reservationId: d._id.toString(),
      reference: d.reference,
      ticketTypeId: d.ticketTypeId.toString(),
      ticketName: d.ticketName,
      quantity: d.quantity,
      unitPrice: d.unitPrice,
      totalAmount: d.totalAmount,
      status: d.status,
    }));
    return {
      groupId: first.groupId.toString(),
      status: groupStatus(docs),
      expiresAt: first.expiresAt.toISOString(),
      serverTime: now.toISOString(),
      currency: 'INR',
      totalAmount: docs.reduce((sum, d) => sum + d.totalAmount, 0),
      items,
      event: {
        id: first.eventId.toString(),
        slug: event?.slug ?? '',
        title: event?.title ?? 'Event',
        startsAt: event?.startsAt?.toISOString() ?? '',
        timezone: event?.timezone ?? 'Asia/Kolkata',
        venueName: event?.location?.venueName ?? null,
        city: event?.location?.city ?? null,
        coverImageUrl: buildImageUrl(
          this.publicEvents.cloudName,
          event?.coverImage ?? null,
          'c_fill,w_480,h_270,f_auto,q_auto',
        ),
      },
      bookingId: docs.find((d) => d.bookingId)?.bookingId?.toString() ?? null,
    };
  }

  // --- Releasing holds -----------------------------------------------------------------------

  /**
   * Releases the ACTIVE reservations of a group in one transaction. Each
   * reservation flips `active -> to` conditionally; only flipped ones return
   * inventory and quota. Returns how many reservations were released.
   */
  private async releaseGroup(
    groupId: Types.ObjectId,
    to: 'expired' | 'cancelled',
    options: { reason?: string; dueBefore?: Date; userId?: string; now?: Date } = {},
  ): Promise<number> {
    const now = options.now ?? new Date();
    const released = await runInTransaction(async (session) => {
      const filter: Record<string, unknown> = { groupId, status: 'active' };
      if (options.dueBefore) filter.expiresAt = { $lte: options.dueBefore };
      if (options.userId) filter.userId = new Types.ObjectId(options.userId);
      const candidates = await ReservationModel.find(filter).session(session).lean();
      let count = 0;
      for (const r of candidates) {
        const flipped = await ReservationModel.updateOne(
          { _id: r._id, status: 'active' },
          {
            $set: {
              status: to,
              releasedAt: now,
              ...(to === 'expired'
                ? { expiredAt: now }
                : { cancelledAt: now, cancelReason: options.reason ?? 'customer' }),
            },
            $unset: { activeHold: 1 },
          },
          { session },
        );
        if (flipped.modifiedCount !== 1) continue;
        const returned = await TicketTypeModel.updateOne(
          { _id: r.ticketTypeId, reservedQuantity: { $gte: r.quantity } },
          { $inc: { reservedQuantity: -r.quantity, availableQuantity: r.quantity } },
          { session },
        );
        if (returned.modifiedCount !== 1) {
          // Would break the inventory invariant: abort the whole transaction.
          throw AppError.internal('Inventory inconsistency while releasing a reservation');
        }
        await CustomerQuotaModel.updateOne(
          { userId: r.userId, ticketTypeId: r.ticketTypeId, held: { $gte: r.quantity } },
          { $inc: { held: -r.quantity } },
          { session },
        );
        count += 1;
      }
      return { count, eventId: candidates[0]?.eventId ?? null };
    });
    if (released.count > 0 && released.eventId) await this.refreshPricing(released.eventId);
    return released.count;
  }

  /** Expiry job / sweep entry point. Idempotent and safe after confirm or cancel (no-op). */
  async expireGroup(groupId: string, now = new Date()): Promise<{ expired: number }> {
    const id = Types.ObjectId.isValid(groupId) ? new Types.ObjectId(groupId) : null;
    if (!id) return { expired: 0 };
    return { expired: await this.releaseGroup(id, 'expired', { dueBefore: now, now }) };
  }

  async cancelGroup(userId: string, groupId: string, now = new Date()): Promise<ReservationGroup> {
    const docs = await this.loadGroup(groupId, userId);
    if (docs.every((d) => d.status !== 'active')) return this.toGroup(docs, now);
    await this.releaseGroup(docs[0]!.groupId, 'cancelled', { reason: 'customer', userId, now });
    return this.toGroup(await this.loadGroup(groupId, userId), now);
  }

  /** Releases every active hold of an event (event cancellation / reconciliation). */
  async cancelForEvent(eventId: Types.ObjectId, reason: string): Promise<number> {
    const groups = await ReservationModel.distinct('groupId', { eventId, status: 'active' });
    let released = 0;
    for (const groupId of groups)
      released += await this.releaseGroup(groupId, 'cancelled', { reason });
    return released;
  }

  /** Sweep: expires overdue holds whose job was missed (Redis down, worker crash). */
  async sweepExpired(now = new Date(), limit = 200): Promise<number> {
    const groups = await ReservationModel.find({ status: 'active', expiresAt: { $lte: now } })
      .select('groupId')
      .sort({ expiresAt: 1 })
      .limit(limit)
      .lean();
    let expired = 0;
    for (const groupId of new Set(groups.map((g) => g.groupId.toString()))) {
      try {
        expired += (await this.expireGroup(groupId, now)).expired;
      } catch (err) {
        this.logger.error(
          { err, groupId },
          'Reservation expiry failed; will retry on the next sweep',
        );
      }
    }
    return expired;
  }

  /** Reconciliation: active holds on events that are no longer on sale are cancelled. */
  async reconcile(): Promise<number> {
    const stale = await ReservationModel.aggregate<{ _id: Types.ObjectId }>([
      { $match: { status: 'active' } },
      { $group: { _id: '$eventId' } },
      { $limit: 1000 },
      { $lookup: { from: 'events', localField: '_id', foreignField: '_id', as: 'event' } },
      { $match: { 'event.status': { $ne: 'published' } } },
    ]);
    let released = 0;
    for (const row of stale) released += await this.cancelForEvent(row._id, 'event_unavailable');
    return released;
  }

  // --- Confirmation (used by checkout / payments inside their transaction) ----------------

  /**
   * Moves a group's active reservations to `confirmed` and their inventory from
   * reserved to sold, inside the caller's transaction. Returns false (changing
   * nothing the caller commits) if any reservation is no longer active.
   */
  async confirmGroupInSession(
    session: ClientSession,
    groupId: Types.ObjectId,
    bookingId: Types.ObjectId,
    now = new Date(),
  ): Promise<boolean> {
    const docs = await ReservationModel.find({ groupId }).session(session).lean();
    if (docs.length === 0 || docs.some((d) => d.status !== 'active')) return false;
    for (const r of docs) {
      const flipped = await ReservationModel.updateOne(
        { _id: r._id, status: 'active' },
        { $set: { status: 'confirmed', confirmedAt: now, bookingId }, $unset: { activeHold: 1 } },
        { session },
      );
      if (flipped.modifiedCount !== 1)
        throw AppError.conflict('Reservation changed during confirmation', 'RESERVATION_CHANGED');
      const sold = await TicketTypeModel.updateOne(
        { _id: r.ticketTypeId, reservedQuantity: { $gte: r.quantity } },
        { $inc: { reservedQuantity: -r.quantity, soldQuantity: r.quantity } },
        { session },
      );
      if (sold.modifiedCount !== 1)
        throw AppError.internal('Inventory inconsistency while confirming');
    }
    const quantity = docs.reduce((sum, d) => sum + d.quantity, 0);
    await EventModel.updateOne(
      { _id: docs[0]!.eventId },
      { $inc: { 'stats.ticketsSold': quantity, 'stats.popularity': quantity * 3 } },
      { session },
    );
    return true;
  }

  /**
   * Re-acquires inventory for a group whose hold already expired (payment
   * arrived late). Succeeds only if the tickets are still available; then the
   * reservations become active again with the given expiry. Caller's transaction.
   */
  async reacquireGroupInSession(
    session: ClientSession,
    groupId: Types.ObjectId,
    expiresAt: Date,
  ): Promise<boolean> {
    const docs = await ReservationModel.find({ groupId }).session(session).lean();
    if (docs.length === 0 || docs.some((d) => d.status !== 'expired')) return false;
    for (const r of docs) {
      const taken = await TicketTypeModel.updateOne(
        { _id: r.ticketTypeId, availableQuantity: { $gte: r.quantity } },
        { $inc: { availableQuantity: -r.quantity, reservedQuantity: r.quantity } },
        { session },
      );
      if (taken.modifiedCount !== 1) return false; // caller aborts
      await ReservationModel.updateOne(
        { _id: r._id, status: 'expired' },
        { $set: { status: 'active', expiresAt, releasedAt: null, expiredAt: null } },
        { session },
      );
      await CustomerQuotaModel.updateOne(
        { userId: r.userId, ticketTypeId: r.ticketTypeId },
        { $inc: { held: r.quantity } },
        { session, upsert: true },
      );
    }
    return true;
  }

  private async refreshPricing(eventId: Types.ObjectId): Promise<void> {
    try {
      await this.tickets.refreshEventPricing(eventId);
    } catch (err) {
      this.logger.warn(
        { err, eventId: eventId.toString() },
        'Pricing refresh failed (the periodic sweep will fix it)',
      );
    }
  }
}
