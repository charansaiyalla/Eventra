import { randomBytes } from 'node:crypto';

import {
  BOOKING_TRANSITIONS,
  type Booking,
  type BookingStatus,
  type CheckoutQuote,
  type CustomerActivity,
  type CustomerBookingSummary,
  type OrganizerBooking,
  type PaginatedResult,
} from '@eventra/shared';
import { Types, type ClientSession } from 'mongoose';
import type { Logger } from 'pino';

import type { CommerceConfig } from '../../config/app.config.js';
import { runInTransaction } from '../../infrastructure/database/transaction.js';
import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { isDuplicateKey, paginationMeta, toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import type { CouponsService } from '../coupons/coupons.service.js';
import type { OutboxService } from '../outbox/outbox.service.js';
import { CouponError } from '../coupons/coupons.service.js';
import type { DashboardService } from '../customers/dashboard.service.js';
import { EventModel } from '../events/event.model.js';
import { ReservationModel } from '../reservations/reservation.model.js';
import type { ReservationsService } from '../reservations/reservations.service.js';
import { TicketTypeModel } from '../tickets/ticket-type.model.js';
import { UserModel } from '../users/user.model.js';

import { BookingModel, type BookingRecord } from './booking.model.js';
import { breakdown } from './pricing.js';

export type LeanBooking = BookingRecord & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };

/** Pending bookings stay payable a little past the hold, for payments already in flight. */
export const BOOKING_PAYMENT_GRACE_MS = 2 * 60_000;

const notFound = () => AppError.notFound('Booking not found', 'BOOKING_NOT_FOUND');

function newReference(): string {
  // Unambiguous alphabet (no 0/O/1/I) for references read over the phone.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(8);
  return `EVT-${Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')}`;
}

export function assertBookingTransition(from: BookingStatus, to: BookingStatus): void {
  if (!BOOKING_TRANSITIONS[from].includes(to)) {
    throw new AppError({
      statusCode: 409,
      code: 'INVALID_BOOKING_TRANSITION',
      message: `A ${from.replace('_', ' ')} booking can't become ${to.replace('_', ' ')}`,
      details: { from, to },
    });
  }
}

export interface CreateBookingInput {
  groupId: string;
  couponCode?: string | undefined;
  acceptTerms: true;
}

/** Runs inside the transaction that changed the booking (must be idempotent, no external calls). */
export type BookingTxListener = (
  session: ClientSession,
  bookingId: Types.ObjectId,
  now: Date,
) => Promise<void>;

export type ConfirmOutcome =
  'confirmed' | 'already_confirmed' | 'inventory_unavailable' | 'not_confirmable';

/**
 * Checkout and bookings. Totals are always computed here from reservation
 * snapshots (never from client input). Creating a booking is one transaction:
 * the booking, the coupon use (conditional, limit-safe) and, for free orders,
 * the reservation confirmation all commit together or not at all. One booking
 * per reservation group, enforced by a unique index, makes retries idempotent.
 */
export class BookingsService {
  private outbox: OutboxService | null = null;
  private readonly confirmationListeners: BookingTxListener[] = [];
  private readonly changeListeners: BookingTxListener[] = [];

  constructor(
    private readonly config: CommerceConfig,
    private readonly reservations: ReservationsService,
    private readonly coupons: CouponsService,
    private readonly audit: AuditService,
    private readonly logger: Logger,
    dashboard: DashboardService,
  ) {
    dashboard.registerBookingsProvider({
      upcoming: (userId, limit) => this.upcomingForDashboard(userId, limit),
      recentActivity: (userId, limit) => this.recentActivity(userId, limit),
    });
  }

  /** Called in the confirming transaction (paid and free paths), e.g. to issue tickets. */
  registerConfirmationListener(listener: BookingTxListener): void {
    this.confirmationListeners.push(listener);
  }

  /** Called in transactions that cancel or refund a booking, e.g. to void tickets. */
  registerChangeListener(listener: BookingTxListener): void {
    this.changeListeners.push(listener);
  }

  async notifyChangedInSession(
    session: ClientSession,
    bookingId: Types.ObjectId,
    now = new Date(),
  ): Promise<void> {
    for (const listener of this.changeListeners) await listener(session, bookingId, now);
  }

  private async notifyConfirmedInSession(
    session: ClientSession,
    bookingId: Types.ObjectId,
    now: Date,
  ): Promise<void> {
    for (const listener of this.confirmationListeners) await listener(session, bookingId, now);
  }

  /** After-commit side effects (confirmation emails) go through the outbox. */
  setOutbox(outbox: OutboxService): void {
    this.outbox = outbox;
  }

  // --- Serialization -------------------------------------------------------------------

  async serialize(booking: LeanBooking): Promise<Booking> {
    const event = await EventModel.findById(booking.eventId)
      .select('slug title startsAt timezone location')
      .lean();
    return {
      id: booking._id.toString(),
      reference: booking.reference,
      status: booking.status,
      paymentStatus: booking.paymentStatus,
      event: {
        id: booking.eventId.toString(),
        slug: event?.slug ?? '',
        title: event?.title ?? 'Event',
        startsAt: event?.startsAt?.toISOString() ?? '',
        timezone: event?.timezone ?? 'Asia/Kolkata',
        venueName: event?.location?.venueName ?? null,
        city: event?.location?.city ?? null,
      },
      items: booking.items.map((item) => ({
        ticketTypeId: item.ticketTypeId.toString(),
        ticketName: item.ticketName,
        ticketDescription: item.ticketDescription ?? null,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        subtotal: item.subtotal,
      })),
      quantity: booking.quantity,
      pricing: {
        subtotal: booking.subtotal,
        discount: booking.discount,
        tax: booking.tax,
        total: booking.totalAmount,
        currency: booking.currency,
        coupon: booking.coupon
          ? {
              code: booking.coupon.code,
              discountType: booking.coupon.discountType,
              discountValue: booking.coupon.discountValue,
            }
          : null,
      },
      reservationGroupId: booking.reservationGroupId.toString(),
      expiresAt: booking.expiresAt.toISOString(),
      createdAt: booking.createdAt.toISOString(),
      confirmedAt: booking.confirmedAt?.toISOString() ?? null,
      cancelledAt: booking.cancelledAt?.toISOString() ?? null,
      refundedAmount: booking.refundedAmount ?? 0,
    };
  }

  // --- Checkout ------------------------------------------------------------------------

  /** Loads the caller's ACTIVE, unexpired reservation group and its event. */
  private async loadCheckout(userId: string, groupId: string, now: Date) {
    const id = toObjectId(groupId, () =>
      AppError.notFound('Reservation not found', 'RESERVATION_NOT_FOUND'),
    );
    const reservations = await ReservationModel.find({ groupId: id, userId })
      .sort({ _id: 1 })
      .lean();
    if (reservations.length === 0)
      throw AppError.notFound('Reservation not found', 'RESERVATION_NOT_FOUND');
    if (
      reservations.some((r) => r.status !== 'active') ||
      reservations.some((r) => r.expiresAt <= now)
    ) {
      throw new AppError({
        statusCode: 409,
        code: 'RESERVATION_EXPIRED',
        message: 'Your ticket hold has expired. Please reserve again.',
      });
    }
    const event = await EventModel.findById(reservations[0]!.eventId).lean();
    if (!event || event.status !== 'published') {
      throw new AppError({
        statusCode: 409,
        code: 'EVENT_NOT_ON_SALE',
        message: 'This event is no longer on sale',
      });
    }
    return { groupId: id, reservations, event };
  }

  /** Server-side price preview. Invalid coupons come back as `couponError`, not an error. */
  async quote(
    userId: string,
    groupId: string,
    couponCode: string | undefined,
    now = new Date(),
  ): Promise<CheckoutQuote> {
    const { reservations, event } = await this.loadCheckout(userId, groupId, now);
    const lines = reservations.map((r) => ({ unitPrice: r.unitPrice, quantity: r.quantity }));
    const subtotal = lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
    let discount = 0;
    let coupon: CheckoutQuote['coupon'] = null;
    let couponError: CheckoutQuote['couponError'] = null;
    if (couponCode) {
      try {
        const applicable = await this.coupons.findApplicable(
          couponCode,
          event,
          userId,
          subtotal,
          now,
        );
        discount = applicable.discount;
        coupon = {
          code: applicable.coupon.code,
          discountType: applicable.coupon.discountType,
          discountValue: applicable.coupon.discountValue,
        };
      } catch (err) {
        if (!(err instanceof CouponError)) throw err;
        couponError = { code: err.code, message: err.message };
      }
    }
    const totals = breakdown(lines, discount, this.config.taxBps);
    return {
      groupId,
      expiresAt: reservations[0]!.expiresAt.toISOString(),
      ...totals,
      currency: 'INR',
      coupon,
      couponError,
    };
  }

  async create(
    userId: string,
    input: CreateBookingInput,
    idempotencyKey: string | undefined,
    context: RequestContext,
    now = new Date(),
  ): Promise<Booking> {
    // Retries (same key, or same reservation group) return the original booking.
    const existing = await BookingModel.findOne({
      userId,
      $or: [
        {
          reservationGroupId: Types.ObjectId.isValid(input.groupId)
            ? new Types.ObjectId(input.groupId)
            : null,
        },
        ...(idempotencyKey ? [{ idempotencyKey }] : []),
      ],
    }).lean();
    if (existing) return this.serialize(existing);

    const { groupId, reservations, event } = await this.loadCheckout(userId, input.groupId, now);
    const tickets = await TicketTypeModel.find({
      _id: { $in: reservations.map((r) => r.ticketTypeId) },
    })
      .select('description')
      .lean();
    const descriptions = new Map(tickets.map((t) => [t._id.toString(), t.description ?? null]));
    const items = reservations.map((r) => ({
      ticketTypeId: r.ticketTypeId,
      ticketName: r.ticketName,
      ticketDescription: descriptions.get(r.ticketTypeId.toString()) ?? null,
      quantity: r.quantity,
      unitPrice: r.unitPrice,
      subtotal: r.unitPrice * r.quantity,
    }));
    const lines = items.map((i) => ({ unitPrice: i.unitPrice, quantity: i.quantity }));
    const subtotal = lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
    const applicable = input.couponCode
      ? await this.coupons.findApplicable(input.couponCode, event, userId, subtotal, now)
      : null;
    const totals = breakdown(lines, applicable?.discount ?? 0, this.config.taxBps);
    const free = totals.total === 0;
    const bookingId = new Types.ObjectId();

    try {
      await runInTransaction(async (session) => {
        await BookingModel.create(
          [
            {
              _id: bookingId,
              reference: newReference(),
              userId,
              eventId: event._id,
              organizationId: event.organizationId,
              reservationGroupId: groupId,
              reservationIds: reservations.map((r) => r._id),
              items,
              quantity: items.reduce((sum, i) => sum + i.quantity, 0),
              subtotal: totals.subtotal,
              discount: totals.discount,
              tax: totals.tax,
              taxBps: this.config.taxBps,
              totalAmount: totals.total,
              currency: 'INR',
              coupon: applicable
                ? {
                    couponId: applicable.coupon._id,
                    code: applicable.coupon.code,
                    discountType: applicable.coupon.discountType,
                    discountValue: applicable.coupon.discountValue,
                  }
                : null,
              status: free ? 'confirmed' : 'pending_payment',
              paymentStatus: free ? 'not_required' : 'unpaid',
              expiresAt: reservations[0]!.expiresAt,
              termsAcceptedAt: now,
              confirmedAt: free ? now : null,
              ...(idempotencyKey && { idempotencyKey }),
            },
          ],
          { session },
        );
        if (applicable && applicable.discount > 0) {
          await this.coupons.reserveInSession(
            session,
            applicable.coupon,
            userId,
            bookingId,
            applicable.discount,
          );
        }
        if (free) {
          // Nothing to pay: secure the tickets right now, in the same transaction.
          const confirmed = await this.reservations.confirmGroupInSession(
            session,
            groupId,
            bookingId,
            now,
          );
          if (!confirmed) {
            throw new AppError({
              statusCode: 409,
              code: 'RESERVATION_EXPIRED',
              message: 'Your ticket hold has expired. Please reserve again.',
            });
          }
          await this.coupons.redeemInSession(session, bookingId);
          await this.notifyConfirmedInSession(session, bookingId, now);
          await this.outbox?.enqueue(
            session,
            'email.booking_confirmed',
            { bookingId: bookingId.toString() },
            `booking-confirmed:${bookingId.toString()}`,
          );
        }
      });
    } catch (err) {
      if (
        isDuplicateKey(err, 'reservation_group_unique') ||
        isDuplicateKey(err, 'user_idempotency_unique')
      ) {
        const winner = await BookingModel.findOne({ userId, reservationGroupId: groupId }).lean();
        if (winner) return this.serialize(winner);
      }
      throw err;
    }

    await this.audit.record({
      action: free ? 'booking.confirmed' : 'booking.created',
      actorUserId: userId,
      organizationId: event.organizationId.toString(),
      target: { type: 'booking', id: bookingId.toString() },
      metadata: {
        total: totals.total,
        discount: totals.discount,
        coupon: applicable?.coupon.code ?? null,
      },
      context,
    });
    return this.get(userId, bookingId.toString());
  }

  // --- Reading -------------------------------------------------------------------------

  async loadOwned(userId: string, bookingId: string): Promise<LeanBooking> {
    const booking = await BookingModel.findOne({
      _id: toObjectId(bookingId, notFound),
      userId,
    }).lean();
    if (!booking) throw notFound();
    return booking;
  }

  async get(userId: string, bookingId: string): Promise<Booking> {
    return this.serialize(await this.loadOwned(userId, bookingId));
  }

  async list(userId: string, page: number, limit: number): Promise<PaginatedResult<Booking>> {
    const filter = { userId: new Types.ObjectId(userId) };
    const [docs, total] = await Promise.all([
      BookingModel.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      BookingModel.countDocuments(filter),
    ]);
    const items = await Promise.all(docs.map((d) => this.serialize(d as LeanBooking)));
    return { items, pagination: paginationMeta(page, limit, total) };
  }

  async listForEvent(
    org: OrganizationContext,
    eventId: string,
    page: number,
    limit: number,
    status?: BookingStatus,
  ): Promise<PaginatedResult<OrganizerBooking>> {
    const eventOid = toObjectId(eventId, () =>
      AppError.notFound('Event not found', 'EVENT_NOT_FOUND'),
    );
    // Tenant scope: the event must belong to this organization.
    if (!(await EventModel.exists({ _id: eventOid, organizationId: org.organizationId }))) {
      throw AppError.notFound('Event not found', 'EVENT_NOT_FOUND');
    }
    const filter: Record<string, unknown> = {
      eventId: eventOid,
      organizationId: new Types.ObjectId(org.organizationId),
    };
    if (status) filter.status = status;
    const [docs, total] = await Promise.all([
      BookingModel.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      BookingModel.countDocuments(filter),
    ]);
    const users = await UserModel.find({ _id: { $in: docs.map((d) => d.userId) } })
      .select('name email')
      .lean();
    const byId = new Map(users.map((u) => [u._id.toString(), u]));
    return {
      items: docs.map((d) => ({
        id: d._id.toString(),
        reference: d.reference,
        status: d.status,
        paymentStatus: d.paymentStatus,
        customer: {
          name: byId.get(d.userId.toString())?.name ?? 'Customer',
          email: byId.get(d.userId.toString())?.email ?? '',
        },
        quantity: d.quantity,
        total: d.totalAmount,
        currency: d.currency,
        createdAt: d.createdAt.toISOString(),
      })),
      pagination: paginationMeta(page, limit, total),
    };
  }

  // --- State changes -------------------------------------------------------------------

  /** Customer abandons an unpaid booking: releases the hold and the coupon use. */
  async cancel(
    userId: string,
    bookingId: string,
    context: RequestContext,
    now = new Date(),
  ): Promise<Booking> {
    const booking = await this.loadOwned(userId, bookingId);
    if (booking.status === 'cancelled') return this.serialize(booking);
    if (booking.paymentStatus === 'pending') {
      throw AppError.conflict(
        'A payment is in progress for this booking. Wait for it to finish.',
        'PAYMENT_IN_PROGRESS',
      );
    }
    assertBookingTransition(booking.status, 'cancelled');
    if (booking.status === 'confirmed') {
      throw AppError.conflict(
        'Confirmed bookings are cancelled through a refund request',
        'USE_REFUND_REQUEST',
      );
    }
    await runInTransaction(async (session) => {
      const flipped = await BookingModel.updateOne(
        {
          _id: booking._id,
          status: { $in: ['pending_payment', 'payment_failed'] },
          paymentStatus: { $ne: 'pending' },
        },
        { $set: { status: 'cancelled', cancelledAt: now } },
        { session },
      );
      if (flipped.modifiedCount !== 1)
        throw AppError.conflict('This booking changed meanwhile', 'BOOKING_CHANGED');
      await this.coupons.releaseInSession(session, booking._id);
    });
    await this.reservations.cancelGroup(userId, booking.reservationGroupId.toString(), now);
    await this.audit.record({
      action: 'booking.cancelled',
      actorUserId: userId,
      organizationId: booking.organizationId.toString(),
      target: { type: 'booking', id: bookingId },
      context,
    });
    return this.get(userId, bookingId);
  }

  /**
   * Confirms a paid booking inside the caller's transaction (payments module).
   * If the hold expired before the payment landed, tries to re-acquire the
   * same tickets; if they are gone, reports `inventory_unavailable` and the
   * caller routes the payment to refund / manual review. Never confirms a
   * booking without inventory.
   */
  async confirmPaidInSession(
    session: ClientSession,
    bookingId: Types.ObjectId,
    now = new Date(),
  ): Promise<ConfirmOutcome> {
    const booking = (await BookingModel.findById(bookingId)
      .session(session)
      .lean()) as LeanBooking | null;
    if (!booking) return 'not_confirmable';
    if (booking.status === 'confirmed') return 'already_confirmed';
    if (!['pending_payment', 'payment_failed', 'expired'].includes(booking.status))
      return 'not_confirmable';

    let secured = await this.reservations.confirmGroupInSession(
      session,
      booking.reservationGroupId,
      booking._id,
      now,
    );
    if (!secured) {
      const reacquired = await this.reservations.reacquireGroupInSession(
        session,
        booking.reservationGroupId,
        new Date(now.getTime() + 60_000),
      );
      if (!reacquired) return 'inventory_unavailable';
      secured = await this.reservations.confirmGroupInSession(
        session,
        booking.reservationGroupId,
        booking._id,
        now,
      );
      if (!secured) return 'inventory_unavailable';
    }
    const flipped = await BookingModel.updateOne(
      { _id: booking._id, status: booking.status },
      { $set: { status: 'confirmed', paymentStatus: 'paid', confirmedAt: now, expiredAt: null } },
      { session },
    );
    if (flipped.modifiedCount !== 1)
      throw AppError.conflict('Booking changed during confirmation', 'BOOKING_CHANGED');
    await this.coupons.redeemInSession(session, booking._id);
    await this.notifyConfirmedInSession(session, booking._id, now);
    return 'confirmed';
  }

  /**
   * Sweep: unpaid bookings past their payment deadline (+ grace) become
   * `expired` and give their coupon use back. A booking whose payment is
   * being processed (`paymentStatus: pending`) is left for payment
   * reconciliation instead.
   */
  async expireOverdue(now = new Date(), limit = 200): Promise<number> {
    const due = await BookingModel.find({
      status: { $in: ['pending_payment', 'payment_failed'] },
      paymentStatus: { $ne: 'pending' },
      expiresAt: { $lte: new Date(now.getTime() - BOOKING_PAYMENT_GRACE_MS) },
    })
      .select('_id reservationGroupId')
      .limit(limit)
      .lean();
    let expired = 0;
    for (const booking of due) {
      try {
        const changed = await runInTransaction(async (session) => {
          const flipped = await BookingModel.updateOne(
            {
              _id: booking._id,
              status: { $in: ['pending_payment', 'payment_failed'] },
              paymentStatus: { $ne: 'pending' },
            },
            { $set: { status: 'expired', expiredAt: now } },
            { session },
          );
          if (flipped.modifiedCount !== 1) return false;
          await this.coupons.releaseInSession(session, booking._id);
          return true;
        });
        if (changed) {
          expired += 1;
          await this.reservations.expireGroup(booking.reservationGroupId.toString(), now);
        }
      } catch (err) {
        this.logger.error(
          { err, bookingId: booking._id.toString() },
          'Booking expiry failed; will retry',
        );
      }
    }
    return expired;
  }

  // --- Dashboard -------------------------------------------------------------------------

  private async upcomingForDashboard(
    userId: string,
    limit: number,
  ): Promise<CustomerBookingSummary[]> {
    const docs = await BookingModel.find({ userId, status: 'confirmed' })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    const events = await EventModel.find({
      _id: { $in: docs.map((d) => d.eventId) },
      endsAt: { $gt: new Date() },
    })
      .select('slug title startsAt timezone')
      .lean();
    const byId = new Map(events.map((e) => [e._id.toString(), e]));
    return docs
      .filter((d) => byId.has(d.eventId.toString()))
      .map((d) => {
        const e = byId.get(d.eventId.toString())!;
        return {
          id: d._id.toString(),
          reference: d.reference,
          eventTitle: e.title,
          eventSlug: e.slug,
          startsAt: e.startsAt?.toISOString() ?? '',
          timezone: e.timezone,
          quantity: d.quantity,
          totalAmount: d.totalAmount,
          currency: d.currency,
          status: d.status,
        };
      })
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .slice(0, limit);
  }

  private async recentActivity(userId: string, limit: number): Promise<CustomerActivity[]> {
    const docs = await BookingModel.find({ userId })
      .sort({ updatedAt: -1 })
      .limit(limit)
      .select('reference status updatedAt')
      .lean();
    return docs.map((d) => ({
      type: `booking.${d.status}`,
      label: `Booking ${d.reference} · ${d.status.replace('_', ' ')}`,
      at: d.updatedAt.toISOString(),
      href: `/account/bookings/${d._id.toString()}`,
    }));
  }
}
