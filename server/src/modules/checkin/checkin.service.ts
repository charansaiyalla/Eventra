import type {
  AttendeeDetail,
  AttendeeFilter,
  AttendeeRow,
  CheckinAttendee,
  CheckinLogEntry,
  CheckinMethod,
  CheckinResult,
  CheckinResultCode,
  CheckinStats,
  PaginatedResult,
} from '@eventra/shared';
import { Types } from 'mongoose';

import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { escapeRegex, paginationMeta, toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import {
  IssuedTicketModel,
  type LeanIssuedTicket,
} from '../digital-tickets/issued-ticket.model.js';
import { hashCredential, looksLikeCredential } from '../digital-tickets/ticket-credentials.js';
import { EventModel } from '../events/event.model.js';
import { RefundModel } from '../refunds/refund.model.js';
import { UserModel } from '../users/user.model.js';

import { CheckinLogModel, type LeanCheckinLog } from './checkin-log.model.js';

const eventNotFound = () => AppError.notFound('Event not found', 'EVENT_NOT_FOUND');
const ticketNotFound = () => AppError.notFound('Ticket not found', 'TICKET_NOT_FOUND');
const TICKET_ID = /^TKT-[A-Z0-9]{10}$/;

const MESSAGES: Record<CheckinResultCode, string> = {
  accepted: 'Checked in. Welcome!',
  already_used: 'This ticket was already used.',
  invalid: 'Not a valid ticket.',
  refunded: 'This ticket was refunded.',
  cancelled: 'This ticket is cancelled.',
  revoked: 'This ticket was revoked by the organizer.',
  wrong_event: 'This ticket is for a different event.',
  access_denied: "You don't have permission to check people in.",
};

const STATUS_RESULT: Record<string, CheckinResultCode> = {
  used: 'already_used',
  refunded: 'refunded',
  cancelled: 'cancelled',
  revoked: 'revoked',
};

type TicketWithEvent = LeanIssuedTicket;

interface Actor {
  userId: string;
  context: RequestContext;
}

/**
 * Door check-in. Verification always runs against the server (no offline
 * mode): the ticket is looked up by the SHA-256 of the scanned credential, and
 * admission is ONE conditional update (`status: valid → used`), so two
 * simultaneous scans of the same code can never both be accepted.
 */
export class CheckinService {
  constructor(private readonly audit: AuditService) {}

  /** The event must belong to the caller's organization (else 404, no leak). */
  private async loadEvent(org: OrganizationContext, eventId: string) {
    const event = await EventModel.findOne({
      _id: toObjectId(eventId, eventNotFound),
      organizationId: org.organizationId,
    })
      .select('title status organizationId')
      .lean();
    if (!event) throw eventNotFound();
    return event;
  }

  private async staffName(userId: string): Promise<string | null> {
    const user = await UserModel.findById(userId).select('name').lean();
    return user?.name ?? null;
  }

  private async attendee(ticket: TicketWithEvent): Promise<CheckinAttendee> {
    return {
      ticketId: ticket.ticketId,
      holderName: ticket.snapshot.holderName,
      ticketName: ticket.snapshot.ticketName,
      bookingReference: ticket.bookingReference,
      status: ticket.status,
      checkedInAt: ticket.checkedInAt?.toISOString() ?? null,
      checkedInByName: ticket.checkedInBy
        ? await this.staffName(ticket.checkedInBy.toString())
        : null,
    };
  }

  private async log(entry: {
    org: OrganizationContext;
    eventId: Types.ObjectId;
    ticket: TicketWithEvent | null;
    result: CheckinResultCode;
    method: CheckinMethod;
    actor: Actor;
    staffName: string | null;
    reason?: string | null;
  }): Promise<void> {
    await CheckinLogModel.create({
      organizationId: entry.org.organizationId,
      eventId: entry.eventId,
      ticket: entry.ticket?._id ?? null,
      ticketId: entry.ticket?.ticketId ?? null,
      holderName: entry.ticket?.snapshot.holderName ?? null,
      result: entry.result,
      method: entry.method,
      staffUserId: entry.actor.userId,
      staffName: entry.staffName,
      reason: entry.reason ?? null,
      requestId: entry.actor.context.requestId ?? null,
    });
  }

  /**
   * Verification pipeline:
   *  1. caller authenticated (middleware)       8. same organization (else invalid: no cross-tenant leak)
   *  2. `checkin.scan` in this org (middleware)  9. same event (else wrong_event)
   *  3. event belongs to the org (else 404)     10. event still runs (cancelled → cancelled)
   *  4. input shape validated                    11. ticket status (used/refunded/cancelled/revoked)
   *  5. credential or ticket-ID format check     12. atomic valid → used update
   *  6. hash the credential (never stored raw)   13. lost the race → already_used
   *  7. look up by hash / ticket ID              14. append the log entry, return attendee
   */
  async verify(
    org: OrganizationContext,
    eventId: string,
    input: { code: string; method: 'camera' | 'manual_entry' },
    actor: Actor,
  ): Promise<CheckinResult> {
    const event = await this.loadEvent(org, eventId);
    const staffName = await this.staffName(actor.userId);
    const now = new Date();
    const finish = async (
      result: CheckinResultCode,
      ticket: TicketWithEvent | null,
      extra: Partial<CheckinResult> = {},
    ): Promise<CheckinResult> => {
      await this.log({
        org,
        eventId: event._id,
        ticket,
        result,
        method: input.method,
        actor,
        staffName,
      });
      return {
        result,
        accepted: result === 'accepted',
        message: MESSAGES[result],
        attendee: ticket ? await this.attendee(ticket) : null,
        scannedAt: now.toISOString(),
        ...extra,
      };
    };

    const code = input.code.trim();
    let ticket: TicketWithEvent | null = null;
    if (looksLikeCredential(code)) {
      ticket = await IssuedTicketModel.findOne({
        credentialHash: hashCredential(code),
      }).lean();
    } else if (TICKET_ID.test(code.toUpperCase())) {
      ticket = await IssuedTicketModel.findOne({
        ticketId: code.toUpperCase(),
      }).lean();
    }
    if (!ticket || ticket.organizationId.toString() !== org.organizationId) {
      return finish('invalid', null);
    }
    if (!ticket.eventId.equals(event._id)) {
      const other = await EventModel.findById(ticket.eventId).select('title').lean();
      return finish('wrong_event', ticket, { ticketEventTitle: other?.title ?? null });
    }
    if (event.status === 'cancelled') return finish('cancelled', ticket);
    if (event.status !== 'published') return finish('invalid', ticket);
    return this.admit(event._id, ticket, actor, now, finish);
  }

  /** Steps 11–13: status check, then the single atomic transition. */
  private async admit(
    eventId: Types.ObjectId,
    ticket: TicketWithEvent,
    actor: Actor,
    now: Date,
    finish: (r: CheckinResultCode, t: TicketWithEvent | null) => Promise<CheckinResult>,
  ): Promise<CheckinResult> {
    if (ticket.status !== 'valid') return finish(STATUS_RESULT[ticket.status] ?? 'invalid', ticket);
    // A customer cancellation in progress (refund that returns the tickets to
    // sale) must not also admit: otherwise the holder could attend and be refunded.
    const cancelling = await RefundModel.exists({
      bookingId: ticket.bookingId,
      openForBooking: true,
      releaseInventory: true,
    });
    if (cancelling) return finish('cancelled', ticket);
    const admitted = (await IssuedTicketModel.findOneAndUpdate(
      { _id: ticket._id, eventId, status: 'valid' },
      { $set: { status: 'used', checkedInAt: now, checkedInBy: new Types.ObjectId(actor.userId) } },
      { returnDocument: 'after' },
    ).lean()) as TicketWithEvent | null;
    if (!admitted) {
      // Another scanner (or a refund) won the race: report what it is now.
      const current = (await IssuedTicketModel.findById(ticket._id).lean()) as TicketWithEvent;
      return finish(STATUS_RESULT[current.status] ?? 'invalid', current);
    }
    return finish('accepted', admitted);
  }

  /** Attendee list: check a person in by hand (e.g. phone dead). Same atomic rule. */
  async manualCheckIn(
    org: OrganizationContext,
    eventId: string,
    ticketId: string,
    actor: Actor,
  ): Promise<CheckinResult> {
    const event = await this.loadEvent(org, eventId);
    const ticket = (await IssuedTicketModel.findOne({
      ticketId,
      eventId: event._id,
    }).lean()) as TicketWithEvent | null;
    if (!ticket) throw ticketNotFound();
    const staffName = await this.staffName(actor.userId);
    const now = new Date();
    const finish = async (result: CheckinResultCode, t: TicketWithEvent | null) => {
      await this.log({
        org,
        eventId: event._id,
        ticket: t,
        result,
        method: 'manual',
        actor,
        staffName,
      });
      return {
        result,
        accepted: result === 'accepted',
        message: MESSAGES[result],
        attendee: t ? await this.attendee(t) : null,
        scannedAt: now.toISOString(),
      };
    };
    if (event.status === 'cancelled') return finish('cancelled', ticket);
    if (event.status !== 'published') return finish('invalid', ticket);
    return this.admit(event._id, ticket, actor, now, finish);
  }

  /** Undo a check-in (wrong person admitted, accidental tap). Reason required; audited. */
  async reverse(
    org: OrganizationContext,
    eventId: string,
    ticketId: string,
    reason: string,
    actor: Actor,
  ): Promise<AttendeeDetail> {
    const event = await this.loadEvent(org, eventId);
    const reverted = (await IssuedTicketModel.findOneAndUpdate(
      { ticketId, eventId: event._id, status: 'used' },
      { $set: { status: 'valid', checkedInAt: null, checkedInBy: null } },
      { returnDocument: 'after' },
    ).lean()) as TicketWithEvent | null;
    if (!reverted) {
      const exists = await IssuedTicketModel.exists({ ticketId, eventId: event._id });
      if (!exists) throw ticketNotFound();
      throw AppError.conflict('Only checked-in tickets can be reversed', 'TICKET_NOT_CHECKED_IN');
    }
    const staffName = await this.staffName(actor.userId);
    await this.log({
      org,
      eventId: event._id,
      ticket: reverted,
      result: 'accepted',
      method: 'reversal',
      actor,
      staffName,
      reason,
    });
    await this.audit.record({
      action: 'checkin.reversed',
      actorUserId: actor.userId,
      organizationId: org.organizationId,
      target: { type: 'ticket', id: ticketId },
      metadata: { eventId, reason },
      context: actor.context,
    });
    return this.attendeeDetail(org, eventId, ticketId);
  }

  // --- Dashboard & attendees ------------------------------------------------------------

  async stats(org: OrganizationContext, eventId: string, now = new Date()): Promise<CheckinStats> {
    const event = await this.loadEvent(org, eventId);
    const [byStatus, byType, rejectedScans, lastHour] = await Promise.all([
      IssuedTicketModel.aggregate<{ _id: string; n: number }>([
        { $match: { eventId: event._id } },
        { $group: { _id: '$status', n: { $sum: 1 } } },
      ]),
      IssuedTicketModel.aggregate<{
        _id: Types.ObjectId;
        name: string;
        admissible: number;
        checkedIn: number;
      }>([
        { $match: { eventId: event._id, status: { $in: ['valid', 'used'] } } },
        {
          $group: {
            _id: '$ticketTypeId',
            name: { $first: '$snapshot.ticketName' },
            admissible: { $sum: 1 },
            checkedIn: { $sum: { $cond: [{ $eq: ['$status', 'used'] }, 1, 0] } },
          },
        },
        { $sort: { name: 1 } },
      ]),
      CheckinLogModel.countDocuments({
        eventId: event._id,
        result: { $ne: 'accepted' },
        method: { $in: ['camera', 'manual_entry', 'manual'] },
      }),
      IssuedTicketModel.countDocuments({
        eventId: event._id,
        status: 'used',
        checkedInAt: { $gte: new Date(now.getTime() - 3_600_000) },
      }),
    ]);
    const count = (s: string) => byStatus.find((b) => b._id === s)?.n ?? 0;
    const checkedIn = count('used');
    const remaining = count('valid');
    return {
      eventId,
      admissible: checkedIn + remaining,
      checkedIn,
      remaining,
      voided: count('cancelled') + count('refunded') + count('revoked'),
      rejectedScans,
      lastHourCheckIns: lastHour,
      byTicketType: byType.map((t) => ({
        ticketTypeId: t._id.toString(),
        name: t.name,
        admissible: t.admissible,
        checkedIn: t.checkedIn,
      })),
    };
  }

  private logDto(log: LeanCheckinLog): CheckinLogEntry {
    return {
      id: log._id.toString(),
      ticketId: log.ticketId ?? null,
      holderName: log.holderName ?? null,
      result: log.result,
      method: log.method,
      staffName: log.staffName ?? null,
      reason: log.reason ?? null,
      createdAt: log.createdAt.toISOString(),
    };
  }

  async logs(
    org: OrganizationContext,
    eventId: string,
    page: number,
    limit: number,
  ): Promise<PaginatedResult<CheckinLogEntry>> {
    const event = await this.loadEvent(org, eventId);
    const filter = { eventId: event._id };
    const [docs, total] = await Promise.all([
      CheckinLogModel.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      CheckinLogModel.countDocuments(filter),
    ]);
    return {
      items: docs.map((d) => this.logDto(d as LeanCheckinLog)),
      pagination: paginationMeta(page, limit, total),
    };
  }

  private async staffNames(tickets: TicketWithEvent[]): Promise<Map<string, string>> {
    const ids = [...new Set(tickets.map((t) => t.checkedInBy?.toString()).filter(Boolean))];
    if (ids.length === 0) return new Map();
    const users = await UserModel.find({ _id: { $in: ids } })
      .select('name')
      .lean();
    return new Map(users.map((u) => [u._id.toString(), u.name]));
  }

  private row(ticket: TicketWithEvent, names: Map<string, string>): AttendeeRow {
    return {
      ticketId: ticket.ticketId,
      holderName: ticket.snapshot.holderName,
      holderEmail: ticket.snapshot.holderEmail,
      ticketTypeId: ticket.ticketTypeId.toString(),
      ticketName: ticket.snapshot.ticketName,
      bookingId: ticket.bookingId.toString(),
      bookingReference: ticket.bookingReference,
      status: ticket.status,
      checkedInAt: ticket.checkedInAt?.toISOString() ?? null,
      checkedInByName: ticket.checkedInBy
        ? (names.get(ticket.checkedInBy.toString()) ?? null)
        : null,
    };
  }

  async attendees(
    org: OrganizationContext,
    eventId: string,
    query: {
      q?: string | undefined;
      filter: AttendeeFilter;
      ticketTypeId?: string | undefined;
      page: number;
      limit: number;
    },
  ): Promise<PaginatedResult<AttendeeRow>> {
    const event = await this.loadEvent(org, eventId);
    const filter: Record<string, unknown> = { eventId: event._id };
    if (query.filter === 'checked_in') filter.status = 'used';
    else if (query.filter === 'not_checked_in') filter.status = 'valid';
    else if (query.filter === 'void') filter.status = { $in: ['cancelled', 'refunded', 'revoked'] };
    if (query.ticketTypeId) filter.ticketTypeId = toObjectId(query.ticketTypeId, ticketNotFound);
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
        .sort({ 'snapshot.holderName': 1, sequence: 1, _id: 1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      IssuedTicketModel.countDocuments(filter),
    ]);
    const tickets = docs as TicketWithEvent[];
    const names = await this.staffNames(tickets);
    return {
      items: tickets.map((t) => this.row(t, names)),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }

  async attendeeDetail(
    org: OrganizationContext,
    eventId: string,
    ticketId: string,
  ): Promise<AttendeeDetail> {
    const event = await this.loadEvent(org, eventId);
    const ticket = (await IssuedTicketModel.findOne({
      ticketId,
      eventId: event._id,
    }).lean()) as TicketWithEvent | null;
    if (!ticket) throw ticketNotFound();
    const [names, history] = await Promise.all([
      this.staffNames([ticket]),
      CheckinLogModel.find({ ticket: ticket._id }).sort({ createdAt: -1 }).limit(50).lean(),
    ]);
    return {
      ...this.row(ticket, names),
      issuedAt: ticket.issuedAt.toISOString(),
      price: ticket.snapshot.price,
      currency: ticket.snapshot.currency,
      revocationReason: ticket.revocationReason ?? null,
      history: history.map((h) => this.logDto(h as LeanCheckinLog)),
    };
  }
}
