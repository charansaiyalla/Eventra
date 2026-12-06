import {
  EVENT_STATUSES,
  type BookingStatus,
  type DailyAmount,
  type EventStatus,
  type PaginatedResult,
  type PaymentStatus,
  type StudioBookingDetail,
  type StudioBookingRow,
  type StudioDashboard,
  type StudioEventSummary,
  type CheckinOverviewEvent,
} from '@eventra/shared';
import { Types } from 'mongoose';

import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { escapeRegex, paginationMeta, toObjectId } from '../../utils/mongo.js';
import { BookingModel, type BookingRecord } from '../bookings/booking.model.js';
import { IssuedTicketModel } from '../digital-tickets/issued-ticket.model.js';
import { EventModel } from '../events/event.model.js';
import { PaymentModel } from '../payments/payment.model.js';
import { RefundModel } from '../refunds/refund.model.js';
import { TicketTypeModel } from '../tickets/ticket-type.model.js';
import { UserModel } from '../users/user.model.js';

export const REPORTING_TIMEZONE = 'Asia/Kolkata';
const DAY = 86_400_000;

const bookingNotFound = () => AppError.notFound('Booking not found', 'BOOKING_NOT_FOUND');
const eventNotFound = () => AppError.notFound('Event not found', 'EVENT_NOT_FOUND');

type LeanBooking = BookingRecord & { _id: Types.ObjectId; createdAt: Date };

/** YYYY-MM-DD of `date` in the reporting zone. */
export function reportingDay(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: REPORTING_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Fills every day in [from, to] (reporting zone) with 0 where no data exists. */
export function fillDays(from: Date, to: Date, values: Map<string, number>): DailyAmount[] {
  const out: DailyAmount[] = [];
  const seen = new Set<string>();
  for (let t = from.getTime(); t <= to.getTime() + DAY - 1; t += DAY / 2) {
    const day = reportingDay(new Date(Math.min(t, to.getTime())));
    if (seen.has(day)) continue;
    seen.add(day);
    out.push({ date: day, value: values.get(day) ?? 0 });
  }
  return out;
}

/** Sums `amountField` per reporting day for documents matched by `match` (dated by `dateField`). */
export async function dailySums(
  model: typeof PaymentModel | typeof RefundModel,
  match: Record<string, unknown>,
  dateField: string,
  amountField: string,
): Promise<Map<string, number>> {
  const rows = await (model as typeof PaymentModel).aggregate<{ _id: string; v: number }>([
    { $match: match },
    {
      $group: {
        _id: {
          $dateToString: {
            format: '%Y-%m-%d',
            date: `$${dateField}`,
            timezone: REPORTING_TIMEZONE,
          },
        },
        v: { $sum: `$${amountField}` },
      },
    },
  ]);
  return new Map(rows.map((r) => [r._id, r.v]));
}

/**
 * Organizer Studio read models: dashboard, event operations, organization-wide
 * bookings. All numbers come from stored records (bookings, payments, refunds,
 * issued tickets); nothing is estimated. Every query is scoped to the caller's
 * organization; revenue is included only for `finance.read`.
 */
export class StudioService {
  private async customers(ids: Types.ObjectId[]) {
    const unique = [...new Set(ids.map(String))];
    const users = await UserModel.find({ _id: { $in: unique } })
      .select('name email')
      .lean();
    return new Map(users.map((u) => [u._id.toString(), { name: u.name, email: u.email }]));
  }

  private async eventTitles(ids: Types.ObjectId[]) {
    const unique = [...new Set(ids.map(String))];
    const events = await EventModel.find({ _id: { $in: unique } })
      .select('title')
      .lean();
    return new Map(events.map((e) => [e._id.toString(), e.title]));
  }

  private async rows(docs: LeanBooking[]): Promise<StudioBookingRow[]> {
    const [customers, titles] = await Promise.all([
      this.customers(docs.map((d) => d.userId)),
      this.eventTitles(docs.map((d) => d.eventId)),
    ]);
    return docs.map((b) => ({
      id: b._id.toString(),
      reference: b.reference,
      status: b.status,
      paymentStatus: b.paymentStatus,
      event: { id: b.eventId.toString(), title: titles.get(b.eventId.toString()) ?? 'Event' },
      customer: customers.get(b.userId.toString()) ?? { name: 'Deleted user', email: '' },
      quantity: b.quantity,
      total: b.totalAmount,
      refundedAmount: b.refundedAmount ?? 0,
      currency: b.currency,
      needsReview: b.needsReview ?? false,
      createdAt: b.createdAt.toISOString(),
    }));
  }

  // --- Dashboard -----------------------------------------------------------------------

  async dashboard(org: OrganizationContext, now = new Date()): Promise<StudioDashboard> {
    const orgId = new Types.ObjectId(org.organizationId);
    const since = new Date(now.getTime() - 30 * DAY);
    // The three sections are independent: run them concurrently (each section
    // keeps its own small number of indexed queries).
    const [events, sales, revenue] = await Promise.all([
      this.dashboardEvents(orgId, now),
      org.permissions.has('booking.read') ? this.dashboardSales(orgId, since) : null,
      org.permissions.has('finance.read') ? this.dashboardRevenue(orgId, since, now) : null,
    ]);
    return { events, sales, revenue };
  }

  private async dashboardEvents(
    orgId: Types.ObjectId,
    now: Date,
  ): Promise<StudioDashboard['events']> {
    const [statusCounts, upcomingEvents] = await Promise.all([
      EventModel.aggregate<{ _id: EventStatus; n: number }>([
        { $match: { organizationId: orgId } },
        { $group: { _id: '$status', n: { $sum: 1 } } },
      ]),
      EventModel.find({
        organizationId: orgId,
        status: 'published',
        $or: [{ endsAt: { $gte: now } }, { endsAt: null, startsAt: { $gte: now } }],
      })
        .select('title status startsAt timezone')
        .sort({ startsAt: 1 })
        .limit(5)
        .lean(),
    ]);
    const counts = Object.fromEntries(EVENT_STATUSES.map((s) => [s, 0])) as Record<
      EventStatus,
      number
    >;
    for (const row of statusCounts) counts[row._id] = row.n;

    const upcomingIds = upcomingEvents.map((e) => e._id);
    const [inventory, checkins] = upcomingIds.length
      ? await Promise.all([
          TicketTypeModel.aggregate<{ _id: Types.ObjectId; capacity: number; sold: number }>([
            { $match: { eventId: { $in: upcomingIds }, status: { $ne: 'archived' } } },
            {
              $group: {
                _id: '$eventId',
                capacity: { $sum: '$capacity' },
                sold: { $sum: '$soldQuantity' },
              },
            },
          ]),
          IssuedTicketModel.aggregate<{ _id: Types.ObjectId; n: number }>([
            { $match: { eventId: { $in: upcomingIds }, status: 'used' } },
            { $group: { _id: '$eventId', n: { $sum: 1 } } },
          ]),
        ])
      : [[], []];
    const inv = new Map(inventory.map((i) => [i._id.toString(), i]));
    const used = new Map(checkins.map((c) => [c._id.toString(), c.n]));
    return {
      counts,
      upcoming: upcomingEvents.map((e) => ({
        id: e._id.toString(),
        title: e.title,
        status: e.status,
        startsAt: e.startsAt?.toISOString() ?? null,
        timezone: e.timezone,
        capacity: inv.get(e._id.toString())?.capacity ?? 0,
        sold: inv.get(e._id.toString())?.sold ?? 0,
        checkedIn: used.get(e._id.toString()) ?? 0,
      })),
    };
  }

  private async dashboardSales(
    orgId: Types.ObjectId,
    since: Date,
  ): Promise<NonNullable<StudioDashboard['sales']>> {
    const [recent, tickets, openRefunds, recentDocs] = await Promise.all([
      BookingModel.countDocuments({ organizationId: orgId, confirmedAt: { $gte: since } }),
      // One pass over the organization's tickets for both ticket counters.
      IssuedTicketModel.aggregate<{ last30: number; allTime: number }>([
        { $match: { organizationId: orgId } },
        {
          $group: {
            _id: null,
            last30: { $sum: { $cond: [{ $gte: ['$issuedAt', since] }, 1, 0] } },
            allTime: { $sum: { $cond: [{ $in: ['$status', ['valid', 'used']] }, 1, 0] } },
          },
        },
      ]),
      RefundModel.countDocuments({ organizationId: orgId, status: 'requested' }),
      BookingModel.find({ organizationId: orgId }).sort({ createdAt: -1, _id: -1 }).limit(5).lean(),
    ]);
    return {
      bookingsLast30Days: recent,
      ticketsSoldLast30Days: tickets[0]?.last30 ?? 0,
      ticketsSoldAllTime: tickets[0]?.allTime ?? 0,
      pendingRefundRequests: openRefunds,
      recentBookings: await this.rows(recentDocs),
    };
  }

  private async dashboardRevenue(
    orgId: Types.ObjectId,
    since: Date,
    now: Date,
  ): Promise<NonNullable<StudioDashboard['revenue']>> {
    const [daily, refunded] = await Promise.all([
      dailySums(
        PaymentModel,
        { organizationId: orgId, status: 'captured', capturedAt: { $gte: since } },
        'capturedAt',
        'amount',
      ),
      RefundModel.aggregate<{ v: number }>([
        { $match: { organizationId: orgId, status: 'succeeded', processedAt: { $gte: since } } },
        { $group: { _id: null, v: { $sum: '$amount' } } },
      ]),
    ]);
    // The 30-day total is the sum of the daily buckets (same filter): no second scan.
    let c = 0;
    for (const v of daily.values()) c += v;
    const r = refunded[0]?.v ?? 0;
    return {
      currency: 'INR',
      capturedLast30Days: c,
      refundedLast30Days: r,
      netLast30Days: c - r,
      dailyCaptured: fillDays(since, now, daily),
    };
  }

  // --- Event operations ------------------------------------------------------------------

  async eventSummary(org: OrganizationContext, eventId: string): Promise<StudioEventSummary> {
    const event = await EventModel.findOne({
      _id: toObjectId(eventId, eventNotFound),
      organizationId: org.organizationId,
    })
      .select('_id')
      .lean();
    if (!event) throw eventNotFound();
    const [types, bookingStatus, issued, checkedIn] = await Promise.all([
      TicketTypeModel.find({ eventId: event._id })
        .select('name price capacity soldQuantity reservedQuantity availableQuantity displayOrder')
        .sort({ displayOrder: 1, _id: 1 })
        .lean(),
      BookingModel.aggregate<{ _id: BookingStatus; n: number }>([
        { $match: { eventId: event._id } },
        { $group: { _id: '$status', n: { $sum: 1 } } },
      ]),
      IssuedTicketModel.countDocuments({ eventId: event._id, status: { $in: ['valid', 'used'] } }),
      IssuedTicketModel.countDocuments({ eventId: event._id, status: 'used' }),
    ]);
    const bookings = { confirmed: 0, pending: 0, cancelled: 0, refunded: 0, other: 0 };
    for (const row of bookingStatus) {
      if (row._id === 'confirmed' || row._id === 'partially_refunded') bookings.confirmed += row.n;
      else if (row._id === 'pending_payment' || row._id === 'payment_failed')
        bookings.pending += row.n;
      else if (row._id === 'cancelled') bookings.cancelled += row.n;
      else if (row._id === 'refunded' || row._id === 'refund_pending') bookings.refunded += row.n;
      else bookings.other += row.n;
    }
    let revenue: StudioEventSummary['revenue'] = null;
    if (org.permissions.has('finance.read')) {
      const [c, r] = await Promise.all([
        PaymentModel.aggregate<{ v: number }>([
          { $match: { eventId: event._id, status: 'captured' } },
          { $group: { _id: null, v: { $sum: '$amount' } } },
        ]),
        RefundModel.aggregate<{ v: number }>([
          { $match: { eventId: event._id, status: 'succeeded' } },
          { $group: { _id: null, v: { $sum: '$amount' } } },
        ]),
      ]);
      const captured = c[0]?.v ?? 0;
      const refunded = r[0]?.v ?? 0;
      revenue = { captured, refunded, net: captured - refunded, currency: 'INR' };
    }
    return {
      eventId,
      ticketTypes: types.map((t) => ({
        id: t._id.toString(),
        name: t.name,
        price: t.price,
        capacity: t.capacity,
        sold: t.soldQuantity,
        reserved: t.reservedQuantity,
        available: t.availableQuantity,
      })),
      bookings,
      ticketsIssued: issued,
      checkedIn,
      revenue,
    };
  }

  /** Events worth opening the scanner for: published or recently held, with live counts. */
  async checkinOverview(
    org: OrganizationContext,
    now = new Date(),
  ): Promise<CheckinOverviewEvent[]> {
    const events = await EventModel.find({
      organizationId: org.organizationId,
      status: { $in: ['published', 'cancelled'] },
      $or: [{ endsAt: { $gte: new Date(now.getTime() - 2 * DAY) } }, { endsAt: null }],
    })
      .select('title status startsAt timezone')
      .sort({ startsAt: 1 })
      .limit(50)
      .lean();
    const counts = await IssuedTicketModel.aggregate<{
      _id: Types.ObjectId;
      admissible: number;
      used: number;
    }>([
      {
        $match: { eventId: { $in: events.map((e) => e._id) }, status: { $in: ['valid', 'used'] } },
      },
      {
        $group: {
          _id: '$eventId',
          admissible: { $sum: 1 },
          used: { $sum: { $cond: [{ $eq: ['$status', 'used'] }, 1, 0] } },
        },
      },
    ]);
    const byEvent = new Map(counts.map((c) => [c._id.toString(), c]));
    return events.map((e) => ({
      id: e._id.toString(),
      title: e.title,
      status: e.status,
      startsAt: e.startsAt?.toISOString() ?? null,
      timezone: e.timezone,
      admissible: byEvent.get(e._id.toString())?.admissible ?? 0,
      checkedIn: byEvent.get(e._id.toString())?.used ?? 0,
    }));
  }

  // --- Bookings ---------------------------------------------------------------------------

  async listBookings(
    org: OrganizationContext,
    query: {
      eventId?: string | undefined;
      status?: BookingStatus | undefined;
      paymentStatus?: PaymentStatus | undefined;
      q?: string | undefined;
      from?: Date | undefined;
      to?: Date | undefined;
      needsReview?: boolean | undefined;
      page: number;
      limit: number;
    },
  ): Promise<PaginatedResult<StudioBookingRow>> {
    const filter: Record<string, unknown> = {
      organizationId: new Types.ObjectId(org.organizationId),
    };
    if (query.eventId) filter.eventId = toObjectId(query.eventId, eventNotFound);
    if (query.status) filter.status = query.status;
    if (query.paymentStatus) filter.paymentStatus = query.paymentStatus;
    if (query.needsReview) filter.needsReview = true;
    if (query.from || query.to) {
      filter.createdAt = {
        ...(query.from && { $gte: query.from }),
        ...(query.to && { $lte: query.to }),
      };
    }
    if (query.q) {
      const q = query.q.trim();
      const rx = new RegExp(escapeRegex(q), 'i');
      const users = await UserModel.find({ $or: [{ email: rx }, { name: rx }] })
        .select('_id')
        .limit(200)
        .lean();
      filter.$or = [{ reference: rx }, { userId: { $in: users.map((u) => u._id) } }];
    }
    const [docs, total] = await Promise.all([
      BookingModel.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      BookingModel.countDocuments(filter),
    ]);
    return {
      items: await this.rows(docs),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }

  async bookingDetail(org: OrganizationContext, bookingId: string): Promise<StudioBookingDetail> {
    const booking = (await BookingModel.findOne({
      _id: toObjectId(bookingId, bookingNotFound),
      organizationId: org.organizationId,
    }).lean()) as LeanBooking | null;
    if (!booking) throw bookingNotFound();
    const [[row], payments, refunds, tickets] = await Promise.all([
      this.rows([booking]),
      PaymentModel.find({ bookingId: booking._id }).sort({ createdAt: 1 }).lean(),
      RefundModel.find({ bookingId: booking._id }).sort({ createdAt: 1 }).lean(),
      IssuedTicketModel.find({ bookingId: booking._id }).sort({ sequence: 1 }).lean(),
    ]);
    const showMoney = org.permissions.has('finance.read') || org.permissions.has('refund.manage');
    return {
      ...row!,
      items: booking.items.map((i) => ({
        ticketTypeId: i.ticketTypeId.toString(),
        ticketName: i.ticketName,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        subtotal: i.subtotal,
      })),
      pricing: {
        subtotal: booking.subtotal,
        discount: booking.discount,
        tax: booking.tax,
        total: booking.totalAmount,
        couponCode: booking.coupon?.code ?? null,
      },
      confirmedAt: booking.confirmedAt?.toISOString() ?? null,
      cancelledAt: booking.cancelledAt?.toISOString() ?? null,
      reviewReason: booking.reviewReason ?? null,
      payments: showMoney
        ? payments.map((p) => ({
            id: p._id.toString(),
            status: p.status,
            amount: p.amount,
            method: p.method ?? null,
            providerPaymentId: p.providerPaymentId ?? null,
            capturedAt: p.capturedAt?.toISOString() ?? null,
            createdAt: (p as unknown as { createdAt: Date }).createdAt.toISOString(),
          }))
        : [],
      refunds: refunds.map((r) => ({
        id: r._id.toString(),
        status: r.status,
        reason: r.reason,
        amount: r.amount,
        createdAt: (r as unknown as { createdAt: Date }).createdAt.toISOString(),
        processedAt: r.processedAt?.toISOString() ?? null,
      })),
      tickets: tickets.map((t) => ({
        ticketId: t.ticketId,
        ticketName: t.snapshot.ticketName,
        status: t.status,
        checkedInAt: t.checkedInAt?.toISOString() ?? null,
      })),
    };
  }
}
