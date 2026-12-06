import { createHmac } from 'node:crypto';

import type { EventAnalytics, PlatformAnalytics } from '@eventra/shared';
import { Types } from 'mongoose';

import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { isDuplicateKey, toObjectId } from '../../utils/mongo.js';
import { BookingModel } from '../bookings/booking.model.js';
import { EventModel } from '../events/event.model.js';
import { OrganizationModel } from '../organizations/organization.model.js';
import { PaymentModel } from '../payments/payment.model.js';
import { RefundModel } from '../refunds/refund.model.js';
import { ReservationModel } from '../reservations/reservation.model.js';
import { dailySums, fillDays, reportingDay, REPORTING_TIMEZONE } from '../studio/studio.service.js';
import { UserModel } from '../users/user.model.js';

import { EventDailyStatModel, EventVisitorDayModel } from './analytics.model.js';

const DAY = 86_400_000;
/** Repeat views by the same visitor within this window count once. */
export const VIEW_DEDUPE_MS = 30 * 60_000;

const eventNotFound = () => AppError.notFound('Event not found', 'EVENT_NOT_FOUND');

/** Days in [from, to] as reporting-day strings, for $in queries over daily stats. */
function dayKeys(from: Date, to: Date): string[] {
  return fillDays(from, to, new Map()).map((d) => d.date);
}

/**
 * Event analytics. Page views are counted server-side from an explicit
 * beacon, deduplicated per pseudonymous visitor (30-minute window), and
 * skipped entirely for browsers sending Do-Not-Track or Global Privacy Control.
 */
export class AnalyticsService {
  private enabled: () => Promise<boolean> = () => Promise.resolve(true);

  constructor(private readonly secret: string) {}

  /** Feature flag (Module 24): tracking can be switched off platform-wide. */
  setEnabled(check: () => Promise<boolean>): void {
    this.enabled = check;
  }

  private visitorHash(day: string, visitorKey: string): string {
    return createHmac('sha256', this.secret)
      .update(`analytics:${day}:${visitorKey}`)
      .digest('base64url')
      .slice(0, 32);
  }

  /** Records a view. Returns whether it counted (new visitor or outside the dedupe window). */
  async trackView(
    slug: string,
    visitorKey: string,
    now = new Date(),
  ): Promise<{ counted: boolean }> {
    if (!(await this.enabled())) return { counted: false };
    const event = await EventModel.findOne({ slug, status: 'published' })
      .select('_id organizationId')
      .lean();
    if (!event) throw eventNotFound();
    const day = reportingDay(now);
    const visitor = this.visitorHash(day, visitorKey);
    let unique = false;
    try {
      await EventVisitorDayModel.create({ eventId: event._id, day, visitor, lastSeenAt: now });
      unique = true;
    } catch (err) {
      if (!isDuplicateKey(err, 'visitor_unique')) throw err;
      const refreshed = await EventVisitorDayModel.updateOne(
        {
          eventId: event._id,
          day,
          visitor,
          lastSeenAt: { $lte: new Date(now.getTime() - VIEW_DEDUPE_MS) },
        },
        { $set: { lastSeenAt: now } },
      );
      if (refreshed.modifiedCount === 0) return { counted: false };
    }
    await EventDailyStatModel.updateOne(
      { eventId: event._id, day },
      {
        $inc: { views: 1, uniqueVisitors: unique ? 1 : 0 },
        $setOnInsert: { organizationId: event.organizationId },
      },
      { upsert: true },
    );
    return { counted: true };
  }

  async organizerAnalytics(
    org: OrganizationContext,
    range: { from: Date; to: Date; eventId?: string | undefined },
  ): Promise<EventAnalytics> {
    const orgId = new Types.ObjectId(org.organizationId);
    const scope: Record<string, unknown> = { organizationId: orgId };
    if (range.eventId) {
      const id = toObjectId(range.eventId, eventNotFound);
      if (!(await EventModel.exists({ _id: id, organizationId: orgId }))) throw eventNotFound();
      scope.eventId = id;
    }
    const days = dayKeys(range.from, range.to);
    const window = { $gte: range.from, $lte: range.to };
    const includesSales = org.permissions.has('booking.read');

    const [daily, perEvent] = await Promise.all([
      EventDailyStatModel.aggregate<{ _id: string; views: number; uniques: number }>([
        { $match: { ...scope, day: { $in: days } } },
        {
          $group: { _id: '$day', views: { $sum: '$views' }, uniques: { $sum: '$uniqueVisitors' } },
        },
      ]),
      EventDailyStatModel.aggregate<{ _id: Types.ObjectId; views: number; uniques: number }>([
        { $match: { ...scope, day: { $in: days } } },
        {
          $group: {
            _id: '$eventId',
            views: { $sum: '$views' },
            uniques: { $sum: '$uniqueVisitors' },
          },
        },
        { $sort: { views: -1 } },
        { $limit: 10 },
      ]),
    ]);

    let reservations = 0;
    let confirmed: { _id: Types.ObjectId; bookings: number; tickets: number }[] = [];
    let dailySold = new Map<string, number>();
    let ticketTypes: EventAnalytics['ticketTypes'] = [];
    if (includesSales) {
      const [groups, byEvent, soldByDay, types] = await Promise.all([
        ReservationModel.distinct('groupId', { ...scope, createdAt: window }),
        BookingModel.aggregate<{ _id: Types.ObjectId; bookings: number; tickets: number }>([
          { $match: { ...scope, confirmedAt: window } },
          { $group: { _id: '$eventId', bookings: { $sum: 1 }, tickets: { $sum: '$quantity' } } },
        ]),
        BookingModel.aggregate<{ _id: string; v: number }>([
          { $match: { ...scope, confirmedAt: window } },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: '%Y-%m-%d',
                  date: '$confirmedAt',
                  timezone: REPORTING_TIMEZONE,
                },
              },
              v: { $sum: '$quantity' },
            },
          },
        ]),
        BookingModel.aggregate<{ _id: string; sold: number }>([
          { $match: { ...scope, confirmedAt: window } },
          { $unwind: '$items' },
          { $group: { _id: '$items.ticketName', sold: { $sum: '$items.quantity' } } },
          { $sort: { sold: -1 } },
          { $limit: 10 },
        ]),
      ]);
      reservations = groups.length;
      confirmed = byEvent;
      dailySold = new Map(soldByDay.map((r) => [r._id, r.v]));
      ticketTypes = types.map((t) => ({ name: t._id, sold: t.sold }));
    }

    const views = new Map(daily.map((d) => [d._id, d.views]));
    const uniques = new Map(daily.map((d) => [d._id, d.uniques]));
    const totalViews = daily.reduce((s, d) => s + d.views, 0);
    const totalUniques = daily.reduce((s, d) => s + d.uniques, 0);
    const confirmedBookings = confirmed.reduce((s, c) => s + c.bookings, 0);
    const ticketsSold = confirmed.reduce((s, c) => s + c.tickets, 0);
    const rate = (bookings: number, visitors: number) =>
      visitors > 0 ? Math.round((bookings / visitors) * 10_000) / 10_000 : null;

    const eventIds = [
      ...new Set([
        ...perEvent.map((p) => p._id.toString()),
        ...confirmed.map((c) => c._id.toString()),
      ]),
    ];
    const titles = new Map(
      (
        await EventModel.find({ _id: { $in: eventIds } })
          .select('title')
          .lean()
      ).map((e) => [e._id.toString(), e.title]),
    );
    const confirmedBy = new Map(confirmed.map((c) => [c._id.toString(), c.bookings]));
    const trafficBy = new Map(perEvent.map((p) => [p._id.toString(), p]));

    return {
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      totals: {
        views: totalViews,
        uniqueVisitors: totalUniques,
        reservations,
        confirmedBookings,
        ticketsSold,
        conversionRate: includesSales ? rate(confirmedBookings, totalUniques) : null,
      },
      dailyViews: fillDays(range.from, range.to, views),
      dailyUniqueVisitors: fillDays(range.from, range.to, uniques),
      dailyTicketsSold: fillDays(range.from, range.to, dailySold),
      topEvents: eventIds
        .map((id) => {
          const t = trafficBy.get(id);
          const b = confirmedBy.get(id) ?? 0;
          return {
            eventId: id,
            title: titles.get(id) ?? 'Event',
            views: t?.views ?? 0,
            uniqueVisitors: t?.uniques ?? 0,
            confirmedBookings: b,
            conversionRate: includesSales ? rate(b, t?.uniques ?? 0) : null,
          };
        })
        .sort((a, b) => b.views - a.views || b.confirmedBookings - a.confirmedBookings)
        .slice(0, 10),
      ticketTypes,
      includesSales,
    };
  }

  /** Platform-wide foundation for the super-admin dashboard (Module 24). */
  async platformOverview(now = new Date()): Promise<PlatformAnalytics> {
    return (await this.platformSnapshot(now)).overview;
  }

  /**
   * Platform-wide figures in one round of grouped queries (one per collection
   * instead of one per number), plus the event moderation queue size which
   * falls out of the same event pass.
   */
  async platformSnapshot(
    now = new Date(),
  ): Promise<{ overview: PlatformAnalytics; eventsPendingReview: number }> {
    const since = new Date(now.getTime() - 30 * DAY);
    const flag = (cond: unknown) => ({ $sum: { $cond: [cond, 1, 0] } });
    const [users, orgs, eventCounts, bookings, dailyCaptured, refunded] = await Promise.all([
      UserModel.aggregate<{
        totals: { total: number; newLast30Days: number; suspended: number }[];
        signups: { _id: string; v: number }[];
      }>([
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  total: flag({ $ne: ['$status', 'deactivated'] }),
                  newLast30Days: flag({ $gte: ['$createdAt', since] }),
                  suspended: flag({ $eq: ['$status', 'suspended'] }),
                },
              },
            ],
            signups: [
              { $match: { createdAt: { $gte: since } } },
              {
                $group: {
                  _id: {
                    $dateToString: {
                      format: '%Y-%m-%d',
                      date: '$createdAt',
                      timezone: REPORTING_TIMEZONE,
                    },
                  },
                  v: { $sum: 1 },
                },
              },
            ],
          },
        },
      ]),
      OrganizationModel.aggregate<{ total: number; pending: number; suspended: number }>([
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            pending: flag({ $eq: ['$verification.status', 'pending'] }),
            suspended: flag({ $eq: ['$status', 'suspended'] }),
          },
        },
      ]),
      EventModel.aggregate<{ _id: string; n: number; pendingReview: number }>([
        {
          $group: {
            _id: '$status',
            n: { $sum: 1 },
            pendingReview: flag({ $eq: ['$moderation.reviewStatus', 'pending'] }),
          },
        },
      ]),
      BookingModel.aggregate<{ n: number; tickets: number }>([
        { $match: { confirmedAt: { $gte: since } } },
        { $group: { _id: null, n: { $sum: 1 }, tickets: { $sum: '$quantity' } } },
      ]),
      dailySums(
        PaymentModel,
        { status: 'captured', capturedAt: { $gte: since } },
        'capturedAt',
        'amount',
      ),
      RefundModel.aggregate<{ v: number }>([
        { $match: { status: 'succeeded', processedAt: { $gte: since } } },
        { $group: { _id: null, v: { $sum: '$amount' } } },
      ]),
    ]);
    const u = users[0]?.totals[0];
    const o = orgs[0];
    const count = (s: string) => eventCounts.find((e) => e._id === s)?.n ?? 0;
    let captured = 0;
    for (const v of dailyCaptured.values()) captured += v;
    const overview: PlatformAnalytics = {
      users: {
        total: u?.total ?? 0,
        newLast30Days: u?.newLast30Days ?? 0,
        suspended: u?.suspended ?? 0,
      },
      organizations: {
        total: o?.total ?? 0,
        pendingVerification: o?.pending ?? 0,
        suspended: o?.suspended ?? 0,
      },
      events: {
        published: count('published'),
        draft: count('draft'),
        cancelled: count('cancelled'),
      },
      commerce: {
        bookingsLast30Days: bookings[0]?.n ?? 0,
        ticketsSoldLast30Days: bookings[0]?.tickets ?? 0,
        capturedLast30Days: captured,
        refundedLast30Days: refunded[0]?.v ?? 0,
      },
      dailyCaptured: fillDays(since, now, dailyCaptured),
      dailySignups: fillDays(
        since,
        now,
        new Map((users[0]?.signups ?? []).map((s) => [s._id, s.v])),
      ),
    };
    return {
      overview,
      eventsPendingReview: eventCounts.reduce((n, e) => n + e.pendingReview, 0),
    };
  }
}
