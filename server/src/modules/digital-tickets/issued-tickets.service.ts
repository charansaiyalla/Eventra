import {
  type IssuedTicket,
  type IssuedTicketStatus,
  type MyTicketFilter,
  type OrganizerIssuedTicket,
  type PaginatedResult,
  type TicketQrPresentation,
  type TicketStatusView,
} from '@eventra/shared';
import QRCode from 'qrcode';
import { Types, type ClientSession } from 'mongoose';
import type { Logger } from 'pino';

import type { TicketsConfig } from '../../config/app.config.js';
import { runInTransaction } from '../../infrastructure/database/transaction.js';
import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { escapeRegex, isDuplicateKey, paginationMeta, toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import { BookingModel } from '../bookings/booking.model.js';
import type { BookingsService } from '../bookings/bookings.service.js';
import { EventModel } from '../events/event.model.js';
import type { EventsService } from '../events/events.service.js';
import type { OutboxService } from '../outbox/outbox.service.js';
import { UserModel } from '../users/user.model.js';

import { IssuedTicketModel, type LeanIssuedTicket } from './issued-ticket.model.js';
import {
  deriveCredential,
  hashCredential,
  newCredentialNonce,
  newTicketId,
} from './ticket-credentials.js';
import { renderTicketsPdf } from './ticket-pdf.js';

const notFound = () => AppError.notFound('Ticket not found', 'TICKET_NOT_FOUND');

/** Booking states in which the admission is void (tickets must not scan). */
const VOID_BOOKING_STATUSES = new Set(['cancelled', 'refunded']);

/**
 * Digital tickets. Issued inside the booking-confirmation transaction (paid
 * and free paths), so a confirmed booking always has its tickets; a sweep
 * backfills bookings confirmed before this module existed. Ticket status
 * follows the booking lifecycle (refunds, cancellations) and event
 * cancellation; organizers can revoke individual tickets.
 */
export class IssuedTicketsService {
  constructor(
    private readonly config: TicketsConfig,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly logger: Logger,
    bookings: BookingsService,
    events: EventsService,
  ) {
    bookings.registerConfirmationListener((session, bookingId, now) =>
      this.issueForBookingInSession(session, bookingId, now).then(() => undefined),
    );
    bookings.registerChangeListener((session, bookingId, now) =>
      this.syncWithBookingInSession(session, bookingId, now),
    );
    events.registerCancellationHandler(async (event) => {
      await this.cancelForEvent(event._id);
    });
  }

  // --- Issuance --------------------------------------------------------------------------

  /**
   * Creates the booking's missing tickets (one per unit of quantity). Safe to
   * call repeatedly: sequences already issued are skipped, and the unique
   * (bookingId, sequence) index rejects any concurrent duplicate.
   */
  async issueForBookingInSession(
    session: ClientSession,
    bookingId: Types.ObjectId,
    now = new Date(),
  ): Promise<number> {
    const booking = await BookingModel.findById(bookingId).session(session).lean();
    if (booking?.status !== 'confirmed') return 0;
    const existing = await IssuedTicketModel.countDocuments({ bookingId }).session(session);
    if (existing >= booking.quantity) {
      if (!booking.ticketsIssuedAt) {
        await BookingModel.updateOne(
          { _id: bookingId },
          { $set: { ticketsIssuedAt: now } },
          { session },
        );
      }
      return 0;
    }
    const [event, user] = await Promise.all([
      EventModel.findById(booking.eventId)
        .select('title slug startsAt endsAt timezone location')
        .session(session)
        .lean(),
      UserModel.findById(booking.userId).select('name email').session(session).lean(),
    ]);
    if (!event || !user) throw AppError.internal('Booking references a missing event or user');

    const location = event.location;
    const online = location?.type === 'online';
    const units = booking.items.flatMap((item) =>
      Array.from({ length: item.quantity }, () => item),
    );
    const docs = units.slice(existing).map((item, index) => {
      const nonce = newCredentialNonce();
      return {
        ticketId: newTicketId(),
        bookingId,
        bookingReference: booking.reference,
        sequence: existing + index + 1,
        userId: booking.userId,
        eventId: booking.eventId,
        organizationId: booking.organizationId,
        ticketTypeId: item.ticketTypeId,
        snapshot: {
          ticketName: item.ticketName,
          eventTitle: event.title,
          eventSlug: event.slug,
          startsAt: event.startsAt ?? null,
          endsAt: event.endsAt ?? null,
          timezone: event.timezone,
          venueName: online ? null : (location?.venueName ?? null),
          address: online
            ? (location?.onlinePlatform ?? 'Online')
            : (location?.formattedAddress ?? null),
          online,
          holderName: user.name,
          holderEmail: user.email,
          price: item.unitPrice,
          currency: booking.currency,
        },
        credentialNonce: nonce,
        credentialHash: hashCredential(deriveCredential(this.config.credentialSecret, nonce)),
        status: 'valid' as const,
        issuedAt: now,
      };
    });
    await IssuedTicketModel.insertMany(docs, { session });
    await BookingModel.updateOne(
      { _id: bookingId },
      { $set: { ticketsIssuedAt: now } },
      { session },
    );
    await this.outbox.enqueue(
      session,
      'email.tickets_issued',
      { bookingId: bookingId.toString() },
      `tickets-issued:${bookingId.toString()}`,
    );
    await this.audit.record(
      {
        action: 'tickets.issued',
        organizationId: booking.organizationId.toString(),
        target: { type: 'booking', id: bookingId.toString() },
        metadata: { count: docs.length, ticketIds: docs.map((d) => d.ticketId) },
      },
      session,
    );
    return docs.length;
  }

  /**
   * Recovery: confirmed bookings without tickets (confirmed before this module,
   * or a listener failure), and valid tickets of cancelled events.
   */
  async sweep(now = new Date(), limit = 100): Promise<{ issued: number; cancelled: number }> {
    const pending = await BookingModel.find({ status: 'confirmed', ticketsIssuedAt: null })
      .select('_id')
      .limit(limit)
      .lean();
    let issued = 0;
    for (const { _id } of pending) {
      try {
        issued += await runInTransaction((session) =>
          this.issueForBookingInSession(session, _id, now),
        );
      } catch (err) {
        if (!isDuplicateKey(err, 'booking_sequence_unique')) {
          this.logger.warn({ err, bookingId: _id.toString() }, 'ticket issuance sweep failed');
        }
      }
    }
    const cancelledEvents = await EventModel.find({ status: 'cancelled' }).select('_id').lean();
    let cancelled = 0;
    if (cancelledEvents.length > 0) {
      cancelled = await this.cancelForEvent(
        cancelledEvents.map((e) => e._id),
        now,
      );
    }
    return { issued, cancelled };
  }

  // --- Lifecycle ---------------------------------------------------------------------------

  /**
   * Mirrors the booking onto its tickets. A booking that is cancelled, fully
   * refunded, or whose sold inventory was released (customer cancellation
   * with a partial refund) voids its tickets. A partial refund that keeps the
   * booking (organizer goodwill refund) leaves tickets valid. Used tickets
   * stay used: the admission already happened.
   */
  async syncWithBookingInSession(
    session: ClientSession,
    bookingId: Types.ObjectId,
    now = new Date(),
  ): Promise<void> {
    const booking = await BookingModel.findById(bookingId).session(session).lean();
    if (!booking) return;
    const voided = booking.inventoryReleased || VOID_BOOKING_STATUSES.has(booking.status);
    if (!voided) return;
    const refunded = (booking.refundedAmount ?? 0) > 0 || booking.status === 'refunded';
    const result = refunded
      ? await IssuedTicketModel.updateMany(
          { bookingId, status: { $in: ['valid', 'cancelled'] } },
          { $set: { status: 'refunded', refundedAt: now } },
          { session },
        )
      : await IssuedTicketModel.updateMany(
          { bookingId, status: 'valid' },
          { $set: { status: 'cancelled', cancelledAt: now } },
          { session },
        );
    if (result.modifiedCount > 0) {
      await this.audit.record(
        {
          action: refunded ? 'tickets.refunded' : 'tickets.cancelled',
          organizationId: booking.organizationId.toString(),
          target: { type: 'booking', id: bookingId.toString() },
          metadata: { count: result.modifiedCount, bookingStatus: booking.status },
        },
        session,
      );
    }
  }

  /** Event cancelled: every still-valid ticket stops scanning (refunds follow per booking). */
  async cancelForEvent(
    eventIds: Types.ObjectId | Types.ObjectId[],
    now = new Date(),
  ): Promise<number> {
    const ids = Array.isArray(eventIds) ? eventIds : [eventIds];
    const result = await IssuedTicketModel.updateMany(
      { eventId: { $in: ids }, status: 'valid' },
      { $set: { status: 'cancelled', cancelledAt: now } },
    );
    if (result.modifiedCount > 0) {
      await this.audit.record({
        action: 'tickets.cancelled_for_event',
        target: { type: 'event', id: ids.map(String).join(',') },
        metadata: { count: result.modifiedCount },
      });
    }
    return result.modifiedCount;
  }

  /** Organizer revocation (fraud, transfer dispute…). Valid tickets only; audited. */
  async revoke(
    org: OrganizationContext,
    actorId: string,
    ticketId: string,
    reason: string,
    context: RequestContext,
  ): Promise<OrganizerIssuedTicket> {
    const now = new Date();
    const ticket = await IssuedTicketModel.findOneAndUpdate(
      { ticketId, organizationId: org.organizationId, status: 'valid' },
      {
        $set: {
          status: 'revoked',
          revokedAt: now,
          revokedBy: new Types.ObjectId(actorId),
          revocationReason: reason,
        },
      },
      { returnDocument: 'after' },
    ).lean();
    if (!ticket) {
      const current = await IssuedTicketModel.findOne({
        ticketId,
        organizationId: org.organizationId,
      })
        .select('status')
        .lean();
      if (!current) throw notFound();
      throw AppError.conflict(
        `A ${current.status} ticket can't be revoked`,
        'INVALID_TICKET_TRANSITION',
      );
    }
    await this.audit.record({
      action: 'ticket.revoked',
      actorUserId: actorId,
      organizationId: org.organizationId,
      target: { type: 'ticket', id: ticket.ticketId },
      metadata: { reason, bookingId: ticket.bookingId.toString() },
      context,
    });
    return this.organizerDto(ticket);
  }

  // --- Customer reads ------------------------------------------------------------------

  dto(ticket: LeanIssuedTicket): IssuedTicket {
    const s = ticket.snapshot;
    return {
      id: ticket._id.toString(),
      ticketId: ticket.ticketId,
      sequence: ticket.sequence,
      status: ticket.status,
      bookingId: ticket.bookingId.toString(),
      bookingReference: ticket.bookingReference,
      ticketTypeId: ticket.ticketTypeId.toString(),
      ticketName: s.ticketName,
      price: s.price,
      currency: s.currency,
      holderName: s.holderName,
      event: {
        id: ticket.eventId.toString(),
        slug: s.eventSlug,
        title: s.eventTitle,
        startsAt: s.startsAt?.toISOString() ?? null,
        endsAt: s.endsAt?.toISOString() ?? null,
        timezone: s.timezone,
        venueName: s.venueName ?? null,
        address: s.address ?? null,
        online: s.online ?? false,
      },
      issuedAt: ticket.issuedAt.toISOString(),
      checkedInAt: ticket.checkedInAt?.toISOString() ?? null,
      cancelledAt: (ticket.cancelledAt ?? ticket.refundedAt)?.toISOString() ?? null,
      revokedAt: ticket.revokedAt?.toISOString() ?? null,
      revocationReason: ticket.revocationReason ?? null,
    };
  }

  organizerDto(ticket: LeanIssuedTicket): OrganizerIssuedTicket {
    return {
      id: ticket._id.toString(),
      ticketId: ticket.ticketId,
      status: ticket.status,
      eventId: ticket.eventId.toString(),
      bookingId: ticket.bookingId.toString(),
      bookingReference: ticket.bookingReference,
      ticketName: ticket.snapshot.ticketName,
      holderName: ticket.snapshot.holderName,
      holderEmail: ticket.snapshot.holderEmail,
      price: ticket.snapshot.price,
      currency: ticket.snapshot.currency,
      issuedAt: ticket.issuedAt.toISOString(),
      checkedInAt: ticket.checkedInAt?.toISOString() ?? null,
      checkedInBy: ticket.checkedInBy?.toString() ?? null,
      revokedAt: ticket.revokedAt?.toISOString() ?? null,
      revocationReason: ticket.revocationReason ?? null,
    };
  }

  async listMine(
    userId: string,
    filter: MyTicketFilter,
    page: number,
    limit: number,
    now = new Date(),
  ): Promise<PaginatedResult<IssuedTicket>> {
    const base: Record<string, unknown> = { userId: new Types.ObjectId(userId) };
    let query: Record<string, unknown>;
    let sort: Record<string, 1 | -1> = { 'snapshot.startsAt': 1, sequence: 1 };
    switch (filter) {
      case 'upcoming':
        query = {
          ...base,
          status: 'valid',
          $or: [
            { 'snapshot.endsAt': { $gte: now } },
            { 'snapshot.endsAt': null, 'snapshot.startsAt': { $gte: now } },
            { 'snapshot.startsAt': null },
          ],
        };
        break;
      case 'past':
        query = {
          ...base,
          status: 'valid',
          $or: [
            { 'snapshot.endsAt': { $lt: now } },
            { 'snapshot.endsAt': null, 'snapshot.startsAt': { $lt: now } },
          ],
        };
        sort = { 'snapshot.startsAt': -1, sequence: 1 };
        break;
      case 'used':
        query = { ...base, status: 'used' };
        sort = { checkedInAt: -1 };
        break;
      case 'cancelled':
        query = { ...base, status: { $in: ['cancelled', 'refunded', 'revoked'] } };
        sort = { updatedAt: -1 };
        break;
    }
    const [docs, total] = await Promise.all([
      IssuedTicketModel.find(query)
        .sort({ ...sort, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      IssuedTicketModel.countDocuments(query),
    ]);
    return {
      items: docs.map((d) => this.dto(d as LeanIssuedTicket)),
      pagination: paginationMeta(page, limit, total),
    };
  }

  async listForBooking(userId: string, bookingId: string): Promise<IssuedTicket[]> {
    const docs = await IssuedTicketModel.find({
      userId,
      bookingId: toObjectId(bookingId, notFound),
    })
      .sort({ sequence: 1 })
      .lean();
    return docs.map((d) => this.dto(d as LeanIssuedTicket));
  }

  /** Accepts the Mongo id or the public ticketId; only the owner can read it. */
  private async loadOwned(userId: string, ref: string, withCredential = false) {
    const byPublicId = /^TKT-[A-Z0-9]{10}$/.test(ref);
    if (!byPublicId && !Types.ObjectId.isValid(ref)) throw notFound();
    const query = IssuedTicketModel.findOne({
      userId,
      ...(byPublicId ? { ticketId: ref } : { _id: new Types.ObjectId(ref) }),
    });
    if (withCredential) query.select('+credentialNonce');
    const ticket = (await query.lean()) as (LeanIssuedTicket & { credentialNonce?: string }) | null;
    if (!ticket) throw notFound();
    return ticket;
  }

  async getMine(userId: string, ref: string): Promise<IssuedTicket> {
    return this.dto(await this.loadOwned(userId, ref));
  }

  async statusOf(userId: string, ref: string): Promise<TicketStatusView> {
    const ticket = await this.loadOwned(userId, ref);
    return {
      ticketId: ticket.ticketId,
      status: ticket.status,
      checkedInAt: ticket.checkedInAt?.toISOString() ?? null,
    };
  }

  /**
   * Renders the scannable code for a VALID ticket. Rendering again ("regenerate")
   * produces a fresh image of the same credential; the credential itself only
   * changes if the ticket is re-keyed, which this API never does silently.
   */
  async qr(userId: string, ref: string): Promise<TicketQrPresentation> {
    const ticket = await this.loadOwned(userId, ref, true);
    if (ticket.status !== 'valid') {
      throw new AppError({
        statusCode: 409,
        code: 'TICKET_NOT_VALID',
        message: `This ticket is ${ticket.status}; it has no scannable code.`,
        details: { status: ticket.status },
      });
    }
    const svg = await QRCode.toString(this.credentialFor(ticket.credentialNonce), {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 2,
    });
    return {
      ticketId: ticket.ticketId,
      qrDataUrl: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
      generatedAt: new Date().toISOString(),
    };
  }

  credentialFor(nonce: string): string {
    return deriveCredential(this.config.credentialSecret, nonce);
  }

  /** On-demand PDF (never stored). One ticket, or every ticket of a booking. */
  async pdf(
    userId: string,
    scope: { ticketRef: string } | { bookingId: string },
  ): Promise<{ filename: string; buffer: Buffer }> {
    let tickets: (LeanIssuedTicket & { credentialNonce?: string })[];
    if ('ticketRef' in scope) {
      tickets = [await this.loadOwned(userId, scope.ticketRef, true)];
    } else {
      tickets = await IssuedTicketModel.find({
        userId,
        bookingId: toObjectId(scope.bookingId, notFound),
      })
        .select('+credentialNonce')
        .sort({ sequence: 1 })
        .lean();
      if (tickets.length === 0) throw notFound();
    }
    const buffer = await renderTicketsPdf(
      tickets.map((t) => ({
        ticket: this.dto(t),
        credential: t.status === 'valid' ? this.credentialFor(t.credentialNonce) : null,
      })),
    );
    const name = 'ticketRef' in scope ? tickets[0]!.ticketId : tickets[0]!.bookingReference;
    return { filename: `eventra-${name}.pdf`, buffer };
  }

  // --- Organizer reads --------------------------------------------------------------------

  async listForOrganization(
    org: OrganizationContext,
    query: {
      eventId?: string | undefined;
      status?: IssuedTicketStatus | undefined;
      q?: string | undefined;
      page: number;
      limit: number;
    },
  ): Promise<PaginatedResult<OrganizerIssuedTicket>> {
    const filter: Record<string, unknown> = {
      organizationId: new Types.ObjectId(org.organizationId),
    };
    if (query.eventId) filter.eventId = toObjectId(query.eventId, notFound);
    if (query.status) filter.status = query.status;
    if (query.q) {
      const rx = new RegExp(escapeRegex(query.q.trim()), 'i');
      filter.$or = [
        { ticketId: rx },
        { bookingReference: rx },
        { 'snapshot.holderName': rx },
        { 'snapshot.holderEmail': rx },
      ];
    }
    const [docs, total] = await Promise.all([
      IssuedTicketModel.find(filter)
        .sort({ issuedAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      IssuedTicketModel.countDocuments(filter),
    ]);
    return {
      items: docs.map((d) => this.organizerDto(d as LeanIssuedTicket)),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }
}
