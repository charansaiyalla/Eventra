import {
  OPEN_REFUND_STATUSES,
  type FinanceSummary,
  type LedgerEntry,
  type PaginatedResult,
} from '@eventra/shared';
import { Types } from 'mongoose';

import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { paiseToDecimal, toCsv } from '../../utils/csv.js';
import { paginationMeta, toObjectId } from '../../utils/mongo.js';
import { BookingModel } from '../bookings/booking.model.js';
import { EventModel } from '../events/event.model.js';
import { PaymentModel } from '../payments/payment.model.js';
import { RefundModel } from '../refunds/refund.model.js';
import { UserModel } from '../users/user.model.js';

import { dailySums, fillDays } from './studio.service.js';

const DAY = 86_400_000;
/** Hard cap for one CSV export (narrow the date range for more). */
export const LEDGER_EXPORT_LIMIT = 50_000;

export interface FinanceRange {
  from: Date;
  to: Date;
  eventId?: string | undefined;
}

/** Default reporting window: the last 30 days. Ranges longer than 366 days are refused. */
export function resolveRange(from?: Date, to?: Date, now = new Date()): { from: Date; to: Date } {
  const end = to ?? now;
  const start = from ?? new Date(end.getTime() - 30 * DAY);
  if (start > end) throw AppError.badRequest('`from` must be before `to`', 'INVALID_RANGE');
  if (end.getTime() - start.getTime() > 366 * DAY) {
    throw AppError.badRequest('The date range can be at most one year', 'INVALID_RANGE');
  }
  return { from: start, to: end };
}

/** Rounds half up, integer-only (BigInt): never a float in money math. */
function applyBps(amount: number, bps: number): number {
  return Number((BigInt(amount) * BigInt(bps) + 5_000n) / 10_000n);
}

interface LedgerRow {
  _id: Types.ObjectId;
  type: 'payment' | 'refund';
  at: Date;
  amount: number;
  currency: string;
  bookingId: Types.ObjectId;
  eventId: Types.ObjectId;
  method: string | null;
  providerRef: string | null;
}

/**
 * Organizer finance. Definitions (integer paise, from stored records only):
 * - gross sales: ticket subtotal (before discounts and tax) of bookings confirmed in range
 * - captured: payments Razorpay captured in range
 * - refunded: refunds Razorpay confirmed processed in range
 * - net: captured − refunded (before fees)
 * - platform fee: only when PLATFORM_FEE_BPS is configured; provider fees and
 *   settlements are NOT known to Eventra and are never estimated.
 */
export class FinanceService {
  constructor(private readonly config: { platformFeeBps: number | null }) {}

  private async scope(org: OrganizationContext, eventId?: string) {
    const scope: Record<string, unknown> = {
      organizationId: new Types.ObjectId(org.organizationId),
    };
    if (eventId) {
      const id = toObjectId(eventId, () => AppError.notFound('Event not found', 'EVENT_NOT_FOUND'));
      if (!(await EventModel.exists({ _id: id, organizationId: org.organizationId }))) {
        throw AppError.notFound('Event not found', 'EVENT_NOT_FOUND');
      }
      scope.eventId = id;
    }
    return scope;
  }

  async summary(org: OrganizationContext, range: FinanceRange): Promise<FinanceSummary> {
    const scope = await this.scope(org, range.eventId);
    const window = { $gte: range.from, $lte: range.to };
    const capturedMatch = { ...scope, status: 'captured', capturedAt: window };
    const refundedMatch = { ...scope, status: 'succeeded', processedAt: window };

    const [
      sales,
      captured,
      refunded,
      pending,
      exceptions,
      byEventPay,
      byEventRef,
      byMethod,
      dailyC,
      dailyR,
    ] = await Promise.all([
      BookingModel.aggregate<{ gross: number; discounts: number; tax: number }>([
        { $match: { ...scope, confirmedAt: window } },
        {
          $group: {
            _id: null,
            gross: { $sum: '$subtotal' },
            discounts: { $sum: '$discount' },
            tax: { $sum: '$tax' },
          },
        },
      ]),
      PaymentModel.aggregate<{ v: number }>([
        { $match: capturedMatch },
        { $group: { _id: null, v: { $sum: '$amount' } } },
      ]),
      RefundModel.aggregate<{ v: number }>([
        { $match: refundedMatch },
        { $group: { _id: null, v: { $sum: '$amount' } } },
      ]),
      RefundModel.aggregate<{ v: number }>([
        { $match: { ...scope, status: { $in: OPEN_REFUND_STATUSES } } },
        { $group: { _id: null, v: { $sum: '$amount' } } },
      ]),
      PaymentModel.aggregate<{ n: number; v: number }>([
        { $match: { ...scope, status: 'captured', needsReview: true } },
        { $group: { _id: null, n: { $sum: 1 }, v: { $sum: '$amount' } } },
      ]),
      PaymentModel.aggregate<{ _id: Types.ObjectId; v: number }>([
        { $match: capturedMatch },
        { $group: { _id: '$eventId', v: { $sum: '$amount' } } },
      ]),
      RefundModel.aggregate<{ _id: Types.ObjectId; v: number }>([
        { $match: refundedMatch },
        { $group: { _id: '$eventId', v: { $sum: '$amount' } } },
      ]),
      PaymentModel.aggregate<{ _id: string | null; v: number; n: number }>([
        { $match: capturedMatch },
        { $group: { _id: '$method', v: { $sum: '$amount' }, n: { $sum: 1 } } },
        { $sort: { v: -1 } },
      ]),
      dailySums(PaymentModel, capturedMatch, 'capturedAt', 'amount'),
      dailySums(RefundModel, refundedMatch, 'processedAt', 'amount'),
    ]);

    const eventIds = [...new Set([...byEventPay, ...byEventRef].map((r) => r._id.toString()))].map(
      (id) => new Types.ObjectId(id),
    );
    const [events, sold] = await Promise.all([
      EventModel.find({ _id: { $in: eventIds } })
        .select('title')
        .lean(),
      BookingModel.aggregate<{ _id: Types.ObjectId; n: number }>([
        {
          $match: {
            ...scope,
            eventId: { $in: eventIds },
            confirmedAt: window,
          },
        },
        { $group: { _id: '$eventId', n: { $sum: '$quantity' } } },
      ]),
    ]);
    const titles = new Map(events.map((e) => [e._id.toString(), e.title]));
    const soldBy = new Map(sold.map((s) => [s._id.toString(), s.n]));
    const payBy = new Map(byEventPay.map((r) => [r._id.toString(), r.v]));
    const refBy = new Map(byEventRef.map((r) => [r._id.toString(), r.v]));

    const c = captured[0]?.v ?? 0;
    const r = refunded[0]?.v ?? 0;
    const net = c - r;
    const bps = this.config.platformFeeBps;
    const platformFee = bps === null ? null : applyBps(c, bps);

    return {
      currency: 'INR',
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      grossSales: sales[0]?.gross ?? 0,
      discounts: sales[0]?.discounts ?? 0,
      tax: sales[0]?.tax ?? 0,
      captured: c,
      refunded: r,
      pendingRefunds: pending[0]?.v ?? 0,
      net,
      platformFee,
      platformFeeBps: bps,
      providerFee: null,
      netAfterFees: platformFee === null ? null : net - platformFee,
      exceptions: { count: exceptions[0]?.n ?? 0, amount: exceptions[0]?.v ?? 0 },
      byEvent: eventIds
        .map((id) => {
          const key = id.toString();
          const cap = payBy.get(key) ?? 0;
          const ref = refBy.get(key) ?? 0;
          return {
            eventId: key,
            title: titles.get(key) ?? 'Event',
            ticketsSold: soldBy.get(key) ?? 0,
            captured: cap,
            refunded: ref,
            net: cap - ref,
          };
        })
        .sort((a, b) => b.captured - a.captured),
      byMethod: byMethod.map((m) => ({ method: m._id ?? 'unknown', captured: m.v, count: m.n })),
      dailyCaptured: fillDays(range.from, range.to, dailyC),
      dailyRefunded: fillDays(range.from, range.to, dailyR),
    };
  }

  /** Payments in (+) and refunds out (−), newest first, as one paginated ledger. */
  private async ledgerRows(
    org: OrganizationContext,
    range: FinanceRange,
    skip: number,
    limit: number,
  ): Promise<{ rows: LedgerRow[]; total: number }> {
    const scope = await this.scope(org, range.eventId);
    const window = { $gte: range.from, $lte: range.to };
    const [result] = await PaymentModel.aggregate<{
      rows: LedgerRow[];
      total: { n: number }[];
    }>([
      { $match: { ...scope, status: 'captured', capturedAt: window } },
      {
        $project: {
          type: { $literal: 'payment' },
          at: '$capturedAt',
          amount: '$amount',
          currency: '$currency',
          bookingId: 1,
          eventId: 1,
          method: '$method',
          providerRef: '$providerPaymentId',
        },
      },
      {
        $unionWith: {
          coll: RefundModel.collection.name,
          pipeline: [
            { $match: { ...scope, status: 'succeeded', processedAt: window } },
            {
              $project: {
                type: { $literal: 'refund' },
                at: '$processedAt',
                amount: { $multiply: ['$amount', -1] },
                currency: '$currency',
                bookingId: 1,
                eventId: 1,
                method: { $literal: null },
                providerRef: '$providerRefundId',
              },
            },
          ],
        },
      },
      { $sort: { at: -1, _id: -1 } },
      {
        $facet: {
          rows: [{ $skip: skip }, { $limit: limit }],
          total: [{ $count: 'n' }],
        },
      },
    ]);
    return { rows: result?.rows ?? [], total: result?.total[0]?.n ?? 0 };
  }

  private async decorate(rows: LedgerRow[]): Promise<LedgerEntry[]> {
    const bookingIds = [...new Set(rows.map((r) => r.bookingId.toString()))];
    const eventIds = [...new Set(rows.map((r) => r.eventId.toString()))];
    const [bookings, events] = await Promise.all([
      BookingModel.find({ _id: { $in: bookingIds } })
        .select('reference userId')
        .lean(),
      EventModel.find({ _id: { $in: eventIds } })
        .select('title')
        .lean(),
    ]);
    const users = await UserModel.find({ _id: { $in: bookings.map((b) => b.userId) } })
      .select('name')
      .lean();
    const userName = new Map(users.map((u) => [u._id.toString(), u.name]));
    const bookingBy = new Map(bookings.map((b) => [b._id.toString(), b]));
    const titles = new Map(events.map((e) => [e._id.toString(), e.title]));
    return rows.map((r) => {
      const booking = bookingBy.get(r.bookingId.toString());
      return {
        id: r._id.toString(),
        type: r.type,
        occurredAt: r.at.toISOString(),
        amount: r.amount,
        currency: r.currency,
        bookingId: r.bookingId.toString(),
        bookingReference: booking?.reference ?? '',
        eventTitle: titles.get(r.eventId.toString()) ?? 'Event',
        customerName: booking ? (userName.get(booking.userId.toString()) ?? 'Deleted user') : '',
        method: r.method,
        providerReference: r.providerRef,
      };
    });
  }

  async ledger(
    org: OrganizationContext,
    range: FinanceRange,
    page: number,
    limit: number,
  ): Promise<PaginatedResult<LedgerEntry>> {
    const { rows, total } = await this.ledgerRows(org, range, (page - 1) * limit, limit);
    return { items: await this.decorate(rows), pagination: paginationMeta(page, limit, total) };
  }

  /** CSV export of the ledger (formula-injection safe). */
  async ledgerCsv(org: OrganizationContext, range: FinanceRange): Promise<string> {
    const { rows, total } = await this.ledgerRows(org, range, 0, LEDGER_EXPORT_LIMIT);
    if (total > LEDGER_EXPORT_LIMIT) {
      throw AppError.badRequest(
        `More than ${LEDGER_EXPORT_LIMIT} rows: narrow the date range`,
        'EXPORT_TOO_LARGE',
      );
    }
    const entries = await this.decorate(rows);
    return toCsv(
      [
        'Date (UTC)',
        'Type',
        'Amount (INR)',
        'Booking',
        'Event',
        'Customer',
        'Method',
        'Provider reference',
      ],
      entries.map((e) => [
        e.occurredAt,
        e.type,
        // A number (not text), so the formula guard never prefixes negative refunds.
        Number(paiseToDecimal(e.amount)),
        e.bookingReference,
        e.eventTitle,
        e.customerName,
        e.method,
        e.providerReference,
      ]),
    );
  }
}
