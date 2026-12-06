import type { Permission, ReportDescriptor, ReportType } from '@eventra/shared';
import { Types } from 'mongoose';

import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { paiseToDecimal, toCsv, type CsvCell } from '../../utils/csv.js';
import { toObjectId } from '../../utils/mongo.js';
import { BookingModel } from '../bookings/booking.model.js';
import { CheckinLogModel } from '../checkin/checkin-log.model.js';
import { IssuedTicketModel } from '../digital-tickets/issued-ticket.model.js';
import { EventModel } from '../events/event.model.js';
import type { MarketingService } from '../marketing/marketing.service.js';
import { UserModel } from '../users/user.model.js';

export const REPORT_ROW_LIMIT = 50_000;

export const REPORTS: (ReportDescriptor & { permission: Permission })[] = [
  {
    type: 'sales',
    label: 'Sales',
    description: 'Every booking with customer, quantities, discount, tax, total and refunds.',
    permission: 'booking.read',
  },
  {
    type: 'attendees',
    label: 'Attendees',
    description: 'Every issued ticket with holder, ticket type, status and check-in time.',
    permission: 'checkin.read',
  },
  {
    type: 'checkins',
    label: 'Check-in log',
    description: 'Every scan, manual check-in and reversal at the door.',
    permission: 'checkin.read',
  },
  {
    type: 'coupons',
    label: 'Coupon performance',
    description: 'Redemptions, discount given and booking revenue per coupon.',
    permission: 'marketing.manage',
  },
];

/** Amounts as numbers (rupees), so the CSV formula guard never touches them. */
const rupees = (paise: number) => Number(paiseToDecimal(paise));

/** Organizer CSV reports. Each report needs its own permission; rows are tenant-scoped. */
export class ReportsService {
  constructor(private readonly marketing: MarketingService) {}

  available(org: OrganizationContext): ReportDescriptor[] {
    return REPORTS.filter((r) => org.permissions.has(r.permission));
  }

  async csv(
    org: OrganizationContext,
    type: ReportType,
    range: { from: Date; to: Date; eventId?: string | undefined },
  ): Promise<string> {
    const report = REPORTS.find((r) => r.type === type)!;
    if (!org.permissions.has(report.permission)) {
      throw new AppError({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: "You don't have permission to do this",
      });
    }
    const scope: Record<string, unknown> = {
      organizationId: new Types.ObjectId(org.organizationId),
    };
    if (range.eventId) {
      const id = toObjectId(range.eventId, () =>
        AppError.notFound('Event not found', 'EVENT_NOT_FOUND'),
      );
      if (!(await EventModel.exists({ _id: id, organizationId: org.organizationId }))) {
        throw AppError.notFound('Event not found', 'EVENT_NOT_FOUND');
      }
      scope.eventId = id;
    }
    const window = { $gte: range.from, $lte: range.to };
    const guard = (n: number) => {
      if (n > REPORT_ROW_LIMIT) {
        throw AppError.badRequest(
          `More than ${REPORT_ROW_LIMIT} rows: narrow the date range`,
          'EXPORT_TOO_LARGE',
        );
      }
    };
    const titles = async (ids: Types.ObjectId[]) =>
      new Map(
        (
          await EventModel.find({ _id: { $in: [...new Set(ids.map(String))] } })
            .select('title')
            .lean()
        ).map((e) => [e._id.toString(), e.title]),
      );

    switch (type) {
      case 'sales': {
        const filter = { ...scope, createdAt: window };
        guard(await BookingModel.countDocuments(filter));
        const rows = await BookingModel.find(filter)
          .sort({ createdAt: 1 })
          .limit(REPORT_ROW_LIMIT)
          .lean();
        const [events, users] = await Promise.all([
          titles(rows.map((r) => r.eventId)),
          UserModel.find({ _id: { $in: rows.map((r) => r.userId) } })
            .select('name email')
            .lean(),
        ]);
        const userBy = new Map(users.map((u) => [u._id.toString(), u]));
        return toCsv(
          [
            'Reference',
            'Created (UTC)',
            'Confirmed (UTC)',
            'Status',
            'Payment status',
            'Event',
            'Customer',
            'Email',
            'Tickets',
            'Subtotal (INR)',
            'Discount (INR)',
            'Tax (INR)',
            'Total (INR)',
            'Refunded (INR)',
            'Coupon',
          ],
          rows.map((b): CsvCell[] => {
            const u = userBy.get(b.userId.toString());
            return [
              b.reference,
              b.createdAt,
              b.confirmedAt,
              b.status,
              b.paymentStatus,
              events.get(b.eventId.toString()) ?? '',
              u?.name ?? '',
              u?.email ?? '',
              b.quantity,
              rupees(b.subtotal),
              rupees(b.discount),
              rupees(b.tax),
              rupees(b.totalAmount),
              rupees(b.refundedAmount ?? 0),
              b.coupon?.code ?? '',
            ];
          }),
        );
      }
      case 'attendees': {
        const filter = { ...scope, issuedAt: window };
        guard(await IssuedTicketModel.countDocuments(filter));
        const rows = await IssuedTicketModel.find(filter)
          .sort({ issuedAt: 1 })
          .limit(REPORT_ROW_LIMIT)
          .lean();
        return toCsv(
          [
            'Ticket ID',
            'Event',
            'Holder',
            'Email',
            'Ticket type',
            'Status',
            'Checked in (UTC)',
            'Booking',
            'Issued (UTC)',
          ],
          rows.map((t): CsvCell[] => [
            t.ticketId,
            t.snapshot.eventTitle,
            t.snapshot.holderName,
            t.snapshot.holderEmail,
            t.snapshot.ticketName,
            t.status,
            t.checkedInAt,
            t.bookingReference,
            t.issuedAt,
          ]),
        );
      }
      case 'checkins': {
        const filter = { ...scope, createdAt: window };
        guard(await CheckinLogModel.countDocuments(filter));
        const rows = await CheckinLogModel.find(filter)
          .sort({ createdAt: 1 })
          .limit(REPORT_ROW_LIMIT)
          .lean();
        const events = await titles(rows.map((r) => r.eventId));
        return toCsv(
          ['Time (UTC)', 'Event', 'Ticket ID', 'Holder', 'Result', 'Method', 'Staff', 'Reason'],
          rows.map((l): CsvCell[] => [
            l.createdAt,
            events.get(l.eventId.toString()) ?? '',
            l.ticketId,
            l.holderName,
            l.result,
            l.method,
            l.staffName,
            l.reason,
          ]),
        );
      }
      case 'coupons': {
        const rows = await this.marketing.couponPerformance(org);
        return toCsv(
          [
            'Code',
            'Active',
            'Redemptions',
            'Limit',
            'Discount given (INR)',
            'Booking revenue (INR)',
          ],
          rows.map((c): CsvCell[] => [
            c.code,
            c.isActive,
            c.redemptions,
            c.limit,
            rupees(c.discountGiven),
            rupees(c.bookingRevenue),
          ]),
        );
      }
    }
  }
}
