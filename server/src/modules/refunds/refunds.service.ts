import type {
  PaginatedResult,
  Refund,
  RefundEligibility,
  RefundReason,
  RefundStatus,
} from '@eventra/shared';
import { Types, type ClientSession } from 'mongoose';
import type { Logger } from 'pino';

import { runInTransaction } from '../../infrastructure/database/transaction.js';
import {
  PaymentProviderError,
  type ProviderRefund,
} from '../../infrastructure/payments/razorpay.js';
import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { isDuplicateKey, paginationMeta, toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import type { BookingsService } from '../bookings/bookings.service.js';
import { BookingModel } from '../bookings/booking.model.js';
import { bpsOfFloor } from '../bookings/pricing.js';
import type { CouponsService } from '../coupons/coupons.service.js';
import { EventModel } from '../events/event.model.js';
import type { EventsService } from '../events/events.service.js';
import { applicableRefundBps, refundRulesOf } from '../events/refund-rules.js';
import type { OutboxService } from '../outbox/outbox.service.js';
import { PaymentModel } from '../payments/payment.model.js';
import type { PaymentsService } from '../payments/payments.service.js';
import { CustomerQuotaModel } from '../reservations/reservation.model.js';
import { TicketTypeModel } from '../tickets/ticket-type.model.js';
import { UserModel } from '../users/user.model.js';

import { RefundModel, type RefundRecord } from './refund.model.js';

type LeanRefund = RefundRecord & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };

const refundNotFound = () => AppError.notFound('Refund not found', 'REFUND_NOT_FOUND');
const bookingNotFound = () => AppError.notFound('Booking not found', 'BOOKING_NOT_FOUND');
const HOUR_MS = 3_600_000;
const RETRY_UNCERTAIN_AFTER_MS = 2 * 60_000;

/**
 * Refunds and cancellations.
 *
 * Financial safety:
 * - Every refund first RESERVES its amount on the payment with a conditional
 *   update (refunded + reserved + amount <= captured): concurrent or repeated
 *   requests can never over-refund.
 * - One open refund per booking (unique partial index) stops duplicates.
 * - Razorpay is called outside transactions. An uncertain response leaves the
 *   refund `processing`; reconciliation finds it by our receipt (= refund id)
 *   or retries the creation if Razorpay has no record — never both.
 * - `succeeded` and the refunded balances change only when Razorpay reports
 *   the refund processed (webhook or reconciliation), exactly once.
 * - Every financial action is audited.
 */
export class RefundsService {
  constructor(
    private readonly payments: PaymentsService,
    private readonly coupons: CouponsService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly logger: Logger,
    events: EventsService,
    private readonly bookings: BookingsService,
  ) {
    payments.registerRefundWebhookHandler((event, entity) =>
      this.handleRefundWebhook(event, entity),
    );
    outbox.register('refund.required', (payload) => this.handleRefundRequired(payload));
    outbox.register('refund.process', (payload) =>
      this.process(String(payload.refundId)).then(() => undefined),
    );
    outbox.register('event.cancelled.fanout', (payload) =>
      this.fanOutEventCancellation(String(payload.eventId)).then(() => undefined),
    );
    events.registerCancellationHandler(async (event) => {
      await outbox.enqueue(
        null,
        'event.cancelled.fanout',
        { eventId: event._id.toString() },
        `event-cancelled:${event._id.toString()}`,
      );
    });
  }

  private get gateway() {
    const gateway = this.payments.paymentGateway;
    if (!gateway) {
      throw new AppError({
        statusCode: 503,
        code: 'PAYMENTS_DISABLED',
        message: 'Refunds are not available right now',
      });
    }
    return gateway;
  }

  // --- Serialization -------------------------------------------------------------------

  private async serialize(refunds: LeanRefund[], withCustomer = false): Promise<Refund[]> {
    const bookings = await BookingModel.find({ _id: { $in: refunds.map((r) => r.bookingId) } })
      .select('reference')
      .lean();
    const refById = new Map(bookings.map((b) => [b._id.toString(), b.reference]));
    const users = withCustomer
      ? await UserModel.find({ _id: { $in: refunds.map((r) => r.userId) } })
          .select('name email')
          .lean()
      : [];
    const userById = new Map(users.map((u) => [u._id.toString(), u]));
    const events = withCustomer
      ? await EventModel.find({ _id: { $in: refunds.map((r) => r.eventId) } })
          .select('title')
          .lean()
      : [];
    const eventById = new Map(events.map((e) => [e._id.toString(), e.title]));
    return refunds.map((r) => ({
      id: r._id.toString(),
      bookingId: r.bookingId.toString(),
      bookingReference: refById.get(r.bookingId.toString()) ?? '',
      amount: r.amount,
      currency: r.currency,
      reason: r.reason,
      customerNote: r.customerNote ?? null,
      status: r.status,
      rejectionReason: r.rejectionReason ?? null,
      failure: r.failure
        ? { code: r.failure.code ?? null, description: r.failure.description ?? null }
        : null,
      createdAt: r.createdAt.toISOString(),
      approvedAt: r.approvedAt?.toISOString() ?? null,
      processedAt: r.processedAt?.toISOString() ?? null,
      ...(withCustomer && {
        customer: {
          name: userById.get(r.userId.toString())?.name ?? 'Customer',
          email: userById.get(r.userId.toString())?.email ?? '',
        },
        eventTitle: eventById.get(r.eventId.toString()) ?? '',
      }),
    }));
  }

  // --- Customer side ---------------------------------------------------------------------

  async eligibility(
    userId: string,
    bookingId: string,
    now = new Date(),
  ): Promise<RefundEligibility> {
    const booking = await BookingModel.findOne({
      _id: toObjectId(bookingId, bookingNotFound),
      userId,
    }).lean();
    if (!booking) throw bookingNotFound();
    const event = await EventModel.findById(booking.eventId)
      .select('status startsAt policies')
      .lean();
    const rules = refundRulesOf(event?.policies?.refundRules);
    const base = {
      amount: 0,
      refundBps: 0,
      requiresApproval: rules.requiresApproval,
      cancelOnly: booking.totalAmount === 0,
      refundedSoFar: booking.refundedAmount ?? 0,
    };
    const no = (reason: string): RefundEligibility => ({ ...base, eligible: false, reason });

    if (event?.status === 'cancelled')
      return no('This event was cancelled; refunds are issued automatically.');
    if (booking.status !== 'confirmed' && booking.status !== 'partially_refunded') {
      return no(
        booking.status === 'refund_pending'
          ? 'A refund is already in progress.'
          : 'Only confirmed bookings can be cancelled.',
      );
    }
    if (!event?.startsAt || event.startsAt <= now) return no('The event has already started.');
    const bps = applicableRefundBps(rules, (event.startsAt.getTime() - now.getTime()) / HOUR_MS);
    if (bps === 0) {
      return no(
        rules.allowCancellation
          ? 'The cancellation window for this event has closed.'
          : "This event doesn't allow cancellations.",
      );
    }
    if (booking.totalAmount === 0) return { ...base, eligible: true, reason: null, refundBps: bps };
    const payment = await PaymentModel.findOne({
      bookingId: booking._id,
      status: 'captured',
    }).lean();
    if (!payment) return no('No completed payment was found for this booking.');
    const refundable = payment.amount - payment.refundedAmount - payment.refundReserved;
    const amount = bpsOfFloor(refundable, bps);
    if (amount <= 0) return no('Nothing is left to refund on this booking.');
    return { ...base, eligible: true, reason: null, amount, refundBps: bps };
  }

  /** Customer cancellation: free bookings are cancelled outright; paid ones open a refund. */
  async request(
    userId: string,
    bookingId: string,
    note: string | null,
    context: RequestContext,
    now = new Date(),
  ): Promise<{ refund: Refund | null }> {
    const eligibility = await this.eligibility(userId, bookingId, now);
    if (!eligibility.eligible)
      throw AppError.conflict(eligibility.reason ?? 'Not eligible', 'REFUND_NOT_ELIGIBLE');
    const booking = (await BookingModel.findById(bookingId).lean())!;

    if (eligibility.cancelOnly) {
      await runInTransaction(async (session) => {
        const flipped = await BookingModel.updateOne(
          { _id: booking._id, status: 'confirmed' },
          { $set: { status: 'cancelled', cancelledAt: now } },
          { session },
        );
        if (flipped.modifiedCount !== 1)
          throw AppError.conflict('This booking changed meanwhile', 'BOOKING_CHANGED');
        await this.releaseSoldInventory(session, booking._id);
        await this.audit.record(
          {
            action: 'booking.cancelled_by_customer',
            actorUserId: userId,
            organizationId: booking.organizationId.toString(),
            target: { type: 'booking', id: bookingId },
          },
          session,
        );
      });
      return { refund: null };
    }

    const payment = (await PaymentModel.findOne({
      bookingId: booking._id,
      status: 'captured',
    }).lean())!;
    const refund = await this.createRefund({
      bookingId: booking._id,
      paymentId: payment._id,
      providerPaymentId: payment.providerPaymentId!,
      userId: booking.userId,
      organizationId: booking.organizationId,
      eventId: booking.eventId,
      amount: eligibility.amount,
      reason: 'customer_request',
      customerNote: note,
      approved: !eligibility.requiresApproval,
      actorId: userId,
      releaseInventory: true,
      context,
    });
    return { refund: (await this.serialize([refund]))[0]! };
  }

  async listForBooking(userId: string, bookingId: string): Promise<Refund[]> {
    const booking = await BookingModel.findOne({
      _id: toObjectId(bookingId, bookingNotFound),
      userId,
    })
      .select('_id')
      .lean();
    if (!booking) throw bookingNotFound();
    const refunds = (await RefundModel.find({ bookingId: booking._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean()) as LeanRefund[];
    return this.serialize(refunds);
  }

  // --- Organizer side --------------------------------------------------------------------

  async listForOrganization(
    org: OrganizationContext,
    filters: { status?: RefundStatus | undefined; page: number; limit: number },
  ): Promise<PaginatedResult<Refund>> {
    const filter: Record<string, unknown> = {
      organizationId: new Types.ObjectId(org.organizationId),
    };
    if (filters.status) filter.status = filters.status;
    const [docs, total] = await Promise.all([
      RefundModel.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((filters.page - 1) * filters.limit)
        .limit(filters.limit)
        .lean(),
      RefundModel.countDocuments(filter),
    ]);
    return {
      items: await this.serialize(docs, true),
      pagination: paginationMeta(filters.page, filters.limit, total),
    };
  }

  private async loadForOrg(org: OrganizationContext, refundId: string): Promise<LeanRefund> {
    const refund = await RefundModel.findOne({
      _id: toObjectId(refundId, refundNotFound),
      organizationId: org.organizationId,
    }).lean();
    if (!refund) throw refundNotFound();
    return refund;
  }

  async approve(
    org: OrganizationContext,
    actorId: string,
    refundId: string,
    context: RequestContext,
  ): Promise<Refund> {
    const refund = await this.loadForOrg(org, refundId);
    const updated = await RefundModel.findOneAndUpdate(
      { _id: refund._id, status: 'requested' },
      {
        $set: {
          status: 'approved',
          approvedBy: new Types.ObjectId(actorId),
          approvedAt: new Date(),
        },
      },
      { returnDocument: 'after' },
    ).lean();
    if (!updated)
      throw AppError.conflict(
        `A ${refund.status} refund can't be approved`,
        'INVALID_REFUND_TRANSITION',
      );
    await this.audit.record({
      action: 'refund.approved',
      actorUserId: actorId,
      organizationId: org.organizationId,
      target: { type: 'refund', id: refundId },
      metadata: { amount: refund.amount },
      context,
    });
    await this.process(refundId);
    return (
      await this.serialize([(await RefundModel.findById(refund._id).lean()) as LeanRefund], true)
    )[0]!;
  }

  async reject(
    org: OrganizationContext,
    actorId: string,
    refundId: string,
    reason: string,
    context: RequestContext,
  ): Promise<Refund> {
    const refund = await this.loadForOrg(org, refundId);
    await runInTransaction(async (session) => {
      const updated = await RefundModel.updateOne(
        { _id: refund._id, status: 'requested' },
        {
          $set: {
            status: 'rejected',
            rejectedBy: new Types.ObjectId(actorId),
            rejectedAt: new Date(),
            rejectionReason: reason,
          },
          $unset: { openForBooking: 1 },
        },
        { session },
      );
      if (updated.modifiedCount !== 1)
        throw AppError.conflict(
          `A ${refund.status} refund can't be rejected`,
          'INVALID_REFUND_TRANSITION',
        );
      await this.releaseReservation(session, refund);
      await this.syncBooking(session, refund.bookingId);
      await this.outbox.enqueue(
        session,
        'email.refund_update',
        { refundId: refundId, status: 'rejected' },
        `refund-rejected:${refundId}`,
      );
      await this.audit.record(
        {
          action: 'refund.rejected',
          actorUserId: actorId,
          organizationId: org.organizationId,
          target: { type: 'refund', id: refundId },
          metadata: { reason },
          context,
        },
        session,
      );
    });
    return (
      await this.serialize([(await RefundModel.findById(refund._id).lean()) as LeanRefund], true)
    )[0]!;
  }

  /** Organizer-initiated full or partial refund (refund.manage). */
  async initiate(
    org: OrganizationContext,
    actorId: string,
    bookingId: string,
    input: {
      amount?: number | undefined;
      releaseInventory?: boolean | undefined;
      note?: string | null | undefined;
    },
    context: RequestContext,
  ): Promise<Refund> {
    const booking = await BookingModel.findOne({
      _id: toObjectId(bookingId, bookingNotFound),
      organizationId: org.organizationId,
    }).lean();
    if (!booking) throw bookingNotFound();
    if (!['confirmed', 'partially_refunded'].includes(booking.status)) {
      throw AppError.conflict('Only confirmed bookings can be refunded', 'REFUND_NOT_ELIGIBLE');
    }
    const payment = await PaymentModel.findOne({
      bookingId: booking._id,
      status: 'captured',
    }).lean();
    if (!payment?.providerPaymentId)
      throw AppError.conflict('This booking has no captured payment', 'REFUND_NOT_ELIGIBLE');
    const refundable = payment.amount - payment.refundedAmount - payment.refundReserved;
    const amount = input.amount ?? refundable;
    if (amount < 1 || amount > refundable) {
      throw new AppError({
        statusCode: 400,
        code: 'INVALID_REFUND_AMOUNT',
        message: `Refund between ₹0.01 and the refundable ${refundable / 100}`,
        details: { refundable },
      });
    }
    const refund = await this.createRefund({
      bookingId: booking._id,
      paymentId: payment._id,
      providerPaymentId: payment.providerPaymentId,
      userId: booking.userId,
      organizationId: booking.organizationId,
      eventId: booking.eventId,
      amount,
      reason: 'organizer_initiated',
      customerNote: input.note ?? null,
      approved: true,
      actorId,
      releaseInventory: input.releaseInventory ?? false,
      context,
    });
    return (await this.serialize([refund], true))[0]!;
  }

  // --- Creating refunds ------------------------------------------------------------------

  private async createRefund(input: {
    bookingId: Types.ObjectId;
    paymentId: Types.ObjectId | null;
    providerPaymentId: string;
    userId: Types.ObjectId;
    organizationId: Types.ObjectId;
    eventId: Types.ObjectId;
    amount: number;
    reason: RefundReason;
    customerNote: string | null;
    approved: boolean;
    actorId: string | null;
    releaseInventory: boolean;
    /** Duplicate/mismatched payments aren't part of the booking's balance. */
    reserve?: boolean;
    context?: RequestContext;
  }): Promise<LeanRefund> {
    const reserve = input.reserve ?? true;
    const refundId = new Types.ObjectId();
    const affectsBooking = reserve;
    try {
      await runInTransaction(async (session) => {
        if (reserve) {
          if (!input.paymentId) throw AppError.internal('A reserved refund needs a payment');
          // The over-refund guard: one atomic, conditional reservation.
          const reserved = await PaymentModel.updateOne(
            {
              _id: input.paymentId,
              status: 'captured',
              $expr: {
                $lte: [{ $add: ['$refundedAmount', '$refundReserved', input.amount] }, '$amount'],
              },
            },
            { $inc: { refundReserved: input.amount } },
            { session },
          );
          if (reserved.modifiedCount !== 1) {
            throw AppError.conflict(
              'This refund would exceed the amount paid',
              'REFUND_EXCEEDS_BALANCE',
            );
          }
        }
        await RefundModel.create(
          [
            {
              _id: refundId,
              bookingId: input.bookingId,
              paymentId: input.paymentId,
              providerPaymentId: input.providerPaymentId,
              userId: input.userId,
              organizationId: input.organizationId,
              eventId: input.eventId,
              amount: input.amount,
              reason: input.reason,
              customerNote: input.customerNote,
              reserved: reserve,
              status: input.approved ? 'approved' : 'requested',
              ...(affectsBooking && { openForBooking: true }),
              initiatedBy: input.actorId,
              ...(input.approved && { approvedBy: input.actorId, approvedAt: new Date() }),
              releaseInventory: input.releaseInventory,
            },
          ],
          { session },
        );
        if (affectsBooking) await this.syncBooking(session, input.bookingId);
        await this.audit.record(
          {
            action: 'refund.created',
            actorUserId: input.actorId,
            organizationId: input.organizationId.toString(),
            target: { type: 'refund', id: refundId.toString() },
            metadata: {
              bookingId: input.bookingId.toString(),
              amount: input.amount,
              reason: input.reason,
              approved: input.approved,
            },
            context: input.context,
          },
          session,
        );
        // Processing is an after-commit side effect: through the outbox, so it survives a crash.
        if (input.approved)
          await this.outbox.enqueue(
            session,
            'refund.process',
            { refundId: refundId.toString() },
            `refund-process:${refundId.toString()}`,
          );
      });
    } catch (err) {
      if (isDuplicateKey(err, 'one_open_refund_per_booking')) {
        throw AppError.conflict(
          'A refund for this booking is already in progress',
          'REFUND_IN_PROGRESS',
        );
      }
      throw err;
    }
    if (input.approved)
      await this.process(refundId.toString()).catch((err: unknown) =>
        this.logger.warn({ err }, 'Refund processing deferred'),
      );
    return (await RefundModel.findById(refundId).lean()) as LeanRefund;
  }

  /** Outbox: payments flagged money that must go back (late payment without tickets, duplicates, mismatches). */
  private async handleRefundRequired(payload: Record<string, unknown>): Promise<void> {
    const paymentId = typeof payload.paymentId === 'string' ? payload.paymentId : null;
    const payment = paymentId ? await PaymentModel.findById(paymentId).lean() : null;
    const booking = await BookingModel.findById(String(payload.bookingId)).lean();
    if (!booking) return;
    const reason = String(payload.reason) as RefundReason;
    const separatePayment = reason === 'duplicate_payment' || reason === 'amount_mismatch';
    const providerPaymentId =
      (typeof payload.providerPaymentId === 'string' ? payload.providerPaymentId : null) ??
      payment?.providerPaymentId ??
      '';
    if (!providerPaymentId) throw new Error('No provider payment to refund');
    // Idempotent: one system refund per provider payment and reason.
    const existing = await RefundModel.exists({
      providerPaymentId,
      reason,
      status: { $nin: ['failed', 'rejected'] },
    });
    if (existing) return;
    await this.createRefund({
      bookingId: booking._id,
      paymentId: payment?._id ?? null,
      providerPaymentId,
      userId: booking.userId,
      organizationId: booking.organizationId,
      eventId: booking.eventId,
      amount: Number(payload.amount),
      reason,
      customerNote: null,
      approved: true,
      actorId: null,
      releaseInventory: false,
      reserve: !separatePayment && Boolean(payment),
    });
  }

  // --- Processing at Razorpay -------------------------------------------------------------

  /** Sends an approved refund to Razorpay. Safe to call repeatedly. */
  async process(refundId: string, now = new Date()): Promise<RefundStatus | null> {
    const gateway = this.gateway;
    const refund = (await RefundModel.findOneAndUpdate(
      { _id: new Types.ObjectId(refundId), status: 'approved', providerRefundId: null },
      { $set: { status: 'processing', lastAttemptAt: now }, $inc: { attempts: 1 } },
      { returnDocument: 'after' },
    ).lean()) as LeanRefund | null;
    if (!refund) return null; // not approved, or someone else is processing it
    try {
      const providerRefund = await gateway.createRefund(refund.providerPaymentId, {
        amount: refund.amount,
        receipt: refund._id.toString(),
        notes: { bookingId: refund.bookingId.toString(), refundId: refund._id.toString() },
      });
      await RefundModel.updateOne(
        { _id: refund._id, providerRefundId: null },
        { $set: { providerRefundId: providerRefund.id, providerStatus: providerRefund.status } },
      );
      await this.outbox.enqueue(
        null,
        'email.refund_update',
        { refundId, status: 'processing' },
        `refund-processing:${refundId}`,
      );
      if (providerRefund.status !== 'pending') await this.applyProviderRefund(providerRefund);
      return 'processing';
    } catch (err) {
      if (err instanceof PaymentProviderError && err.uncertain) {
        // Unknown whether Razorpay created it: reconciliation looks it up by receipt.
        this.logger.warn({ err, refundId }, 'Refund creation uncertain; will reconcile');
        return 'processing';
      }
      await this.markFailed(
        refund,
        err instanceof PaymentProviderError ? err.providerCode : null,
        (err as Error).message,
      );
      return 'failed';
    }
  }

  private async markFailed(
    refund: LeanRefund,
    code: string | null,
    description: string,
  ): Promise<void> {
    await runInTransaction(async (session) => {
      const updated = await RefundModel.updateOne(
        { _id: refund._id, status: { $in: ['approved', 'processing'] } },
        {
          $set: { status: 'failed', failure: { code, description: description.slice(0, 300) } },
          $unset: { openForBooking: 1 },
        },
        { session },
      );
      if (updated.modifiedCount !== 1) return;
      await this.releaseReservation(session, refund);
      if (refund.reserved) await this.syncBooking(session, refund.bookingId);
      await this.outbox.enqueue(
        session,
        'email.refund_update',
        { refundId: refund._id.toString(), status: 'failed' },
        `refund-failed:${refund._id.toString()}`,
      );
      await this.audit.record(
        {
          action: 'refund.failed',
          organizationId: refund.organizationId.toString(),
          target: { type: 'refund', id: refund._id.toString() },
          metadata: { code },
        },
        session,
      );
    });
  }

  /** Applies Razorpay's refund status (webhook or reconciliation). Exactly-once balance changes. */
  async applyProviderRefund(providerRefund: ProviderRefund): Promise<'processed' | 'ignored'> {
    const refund = (await RefundModel.findOne({
      $or: [
        { providerRefundId: providerRefund.id },
        ...(providerRefund.receipt && Types.ObjectId.isValid(providerRefund.receipt)
          ? [{ _id: new Types.ObjectId(providerRefund.receipt) }]
          : []),
      ],
    }).lean()) as LeanRefund | null;
    if (!refund) return 'ignored';
    if (!refund.providerRefundId) {
      await RefundModel.updateOne(
        { _id: refund._id, providerRefundId: null },
        { $set: { providerRefundId: providerRefund.id } },
      );
    }
    if (providerRefund.status === 'failed') {
      await this.markFailed(refund, 'PROVIDER_FAILED', 'Razorpay could not process the refund');
      return 'processed';
    }
    if (providerRefund.status !== 'processed') {
      await RefundModel.updateOne(
        { _id: refund._id },
        { $set: { providerStatus: providerRefund.status } },
      );
      return 'ignored';
    }
    if (providerRefund.amount !== refund.amount) {
      this.logger.error(
        { refundId: refund._id.toString(), expected: refund.amount, got: providerRefund.amount },
        'Refund amount mismatch',
      );
    }
    let applied = false;
    await runInTransaction(async (session) => {
      const updated = await RefundModel.updateOne(
        { _id: refund._id, status: 'processing' },
        {
          $set: { status: 'succeeded', processedAt: new Date(), providerStatus: 'processed' },
          $unset: { openForBooking: 1 },
        },
        { session },
      );
      if (updated.modifiedCount !== 1) return; // already applied (duplicate webhook)
      applied = true;
      if (refund.reserved && refund.paymentId) {
        const moved = await PaymentModel.updateOne(
          {
            _id: refund.paymentId,
            refundReserved: { $gte: refund.amount },
            $expr: { $lte: [{ $add: ['$refundedAmount', refund.amount] }, '$amount'] },
          },
          { $inc: { refundReserved: -refund.amount, refundedAmount: refund.amount } },
          { session },
        );
        if (moved.modifiedCount !== 1) throw AppError.internal('Refund balance inconsistency');
        await BookingModel.updateOne(
          { _id: refund.bookingId },
          { $inc: { refundedAmount: refund.amount } },
          { session },
        );
        if (refund.releaseInventory) await this.releaseSoldInventory(session, refund.bookingId);
        await this.syncBooking(session, refund.bookingId);
      }
      await this.outbox.enqueue(
        session,
        'email.refund_update',
        { refundId: refund._id.toString(), status: 'succeeded' },
        `refund-succeeded:${refund._id.toString()}`,
      );
      await this.audit.record(
        {
          action: 'refund.succeeded',
          organizationId: refund.organizationId.toString(),
          target: { type: 'refund', id: refund._id.toString() },
          metadata: { amount: refund.amount, providerRefundId: providerRefund.id },
        },
        session,
      );
    });
    return applied ? 'processed' : 'ignored';
  }

  private async handleRefundWebhook(
    event: string,
    entity: Record<string, unknown>,
  ): Promise<'processed' | 'ignored'> {
    if (!['refund.processed', 'refund.failed', 'refund.created'].includes(event)) return 'ignored';
    return this.applyProviderRefund(entity as unknown as ProviderRefund);
  }

  /** Retries approved refunds and settles processing ones against Razorpay. */
  async reconcile(now = new Date(), limit = 50): Promise<{ checked: number }> {
    if (!this.payments.paymentGateway) return { checked: 0 };
    const gateway = this.gateway;
    const refunds = (await RefundModel.find({ status: { $in: ['approved', 'processing'] } })
      .sort({ updatedAt: 1 })
      .limit(limit)
      .lean()) as LeanRefund[];
    for (const refund of refunds) {
      try {
        if (refund.status === 'approved') {
          await this.process(refund._id.toString(), now);
        } else if (refund.providerRefundId) {
          await this.applyProviderRefund(
            await gateway.fetchRefund(refund.providerPaymentId, refund.providerRefundId),
          );
        } else if (
          !refund.lastAttemptAt ||
          now.getTime() - refund.lastAttemptAt.getTime() > RETRY_UNCERTAIN_AFTER_MS
        ) {
          // Uncertain creation: does Razorpay have it (by our receipt)?
          const found = (await gateway.fetchPaymentRefunds(refund.providerPaymentId)).find(
            (r) => r.receipt === refund._id.toString(),
          );
          if (found) {
            await this.applyProviderRefund(found);
          } else {
            // Never created: safe to try again.
            await RefundModel.updateOne(
              { _id: refund._id, status: 'processing', providerRefundId: null },
              { $set: { status: 'approved' } },
            );
            await this.process(refund._id.toString(), now);
          }
        }
      } catch (err) {
        this.logger.warn(
          { err, refundId: refund._id.toString() },
          'Refund reconciliation failed; will retry',
        );
      }
    }
    return { checked: refunds.length };
  }

  // --- Event cancellation -------------------------------------------------------------------

  /**
   * After an event is cancelled: unpaid bookings are cancelled, confirmed paid
   * bookings get a full refund of their remaining balance (customers' pending
   * requests are superseded), free bookings are cancelled, and every affected
   * customer is emailed. Idempotent and resumable (also run by a sweep).
   */
  async fanOutEventCancellation(eventId: string, batch = 200): Promise<number> {
    const event = await EventModel.findById(eventId).select('status').lean();
    if (event?.status !== 'cancelled') return 0;
    const id = new Types.ObjectId(eventId);
    let handled = 0;

    const unpaid = await BookingModel.find({
      eventId: id,
      status: { $in: ['pending_payment', 'payment_failed'] },
      paymentStatus: { $ne: 'pending' },
    })
      .select('_id')
      .limit(batch)
      .lean();
    for (const b of unpaid) {
      await runInTransaction(async (session) => {
        const flipped = await BookingModel.updateOne(
          {
            _id: b._id,
            status: { $in: ['pending_payment', 'payment_failed'] },
            paymentStatus: { $ne: 'pending' },
          },
          { $set: { status: 'cancelled', cancelledAt: new Date() } },
          { session },
        );
        if (flipped.modifiedCount === 1) await this.coupons.releaseInSession(session, b._id);
      });
      handled += 1;
    }

    // refund_pending: a customer request may be open; it is superseded below.
    const confirmed = await BookingModel.find({
      eventId: id,
      status: { $in: ['confirmed', 'partially_refunded', 'refund_pending'] },
      needsReview: { $ne: true },
    })
      .limit(batch)
      .lean();
    for (const booking of confirmed) {
      try {
        if (booking.totalAmount === 0) {
          await runInTransaction(async (session) => {
            await BookingModel.updateOne(
              { _id: booking._id, status: 'confirmed' },
              { $set: { status: 'cancelled', cancelledAt: new Date() } },
              { session },
            );
            await this.bookings.notifyChangedInSession(session, booking._id);
          });
        } else {
          const open = (await RefundModel.findOne({
            bookingId: booking._id,
            openForBooking: true,
          }).lean()) as LeanRefund | null;
          if (open?.status === 'requested') {
            // Superseded by the full event-cancellation refund.
            await runInTransaction(async (session) => {
              const rejected = await RefundModel.updateOne(
                { _id: open._id, status: 'requested' },
                {
                  $set: {
                    status: 'rejected',
                    rejectedAt: new Date(),
                    rejectionReason: 'Superseded by the event cancellation refund',
                  },
                  $unset: { openForBooking: 1 },
                },
                { session },
              );
              if (rejected.modifiedCount === 1) await this.releaseReservation(session, open);
            });
          } else if (open) {
            continue; // an approved/processing refund finishes first; the sweep comes back
          }
          const payment = await PaymentModel.findOne({
            bookingId: booking._id,
            status: 'captured',
          }).lean();
          const refundable = payment
            ? payment.amount - payment.refundedAmount - payment.refundReserved
            : 0;
          if (payment?.providerPaymentId && refundable > 0) {
            await this.createRefund({
              bookingId: booking._id,
              paymentId: payment._id,
              providerPaymentId: payment.providerPaymentId,
              userId: booking.userId,
              organizationId: booking.organizationId,
              eventId: booking.eventId,
              amount: refundable,
              reason: 'event_cancelled',
              customerNote: null,
              approved: true,
              actorId: null,
              releaseInventory: false,
            });
          }
        }
        await this.outbox.enqueue(
          null,
          'email.event_cancelled',
          { bookingId: booking._id.toString() },
          `event-cancelled-email:${booking._id.toString()}`,
        );
        handled += 1;
      } catch (err) {
        this.logger.warn(
          { err, bookingId: booking._id.toString() },
          'Event cancellation step failed; the sweep will retry',
        );
      }
    }
    return handled;
  }

  /** Sweep: cancelled events (last 30 days) that still have bookings to handle. */
  async sweepCancelledEvents(now = new Date()): Promise<number> {
    const events = await EventModel.find({
      status: 'cancelled',
      'cancellation.cancelledAt': { $gte: new Date(now.getTime() - 30 * 86_400_000) },
    })
      .select('_id')
      .limit(50)
      .lean();
    let handled = 0;
    for (const event of events) {
      const pending = await BookingModel.exists({
        eventId: event._id,
        $or: [
          { status: { $in: ['confirmed', 'partially_refunded'] } },
          { status: 'refund_pending', needsReview: { $ne: true } },
          {
            status: { $in: ['pending_payment', 'payment_failed'] },
            paymentStatus: { $ne: 'pending' },
          },
        ],
      });
      if (pending) handled += await this.fanOutEventCancellation(event._id.toString());
    }
    return handled;
  }

  // --- Helpers -------------------------------------------------------------------------------

  private async releaseReservation(session: ClientSession, refund: LeanRefund): Promise<void> {
    if (!refund.reserved || !refund.paymentId) return;
    await PaymentModel.updateOne(
      { _id: refund.paymentId, refundReserved: { $gte: refund.amount } },
      { $inc: { refundReserved: -refund.amount } },
      { session },
    );
  }

  /** Returns a cancelled booking's sold tickets to inventory, exactly once. */
  private async releaseSoldInventory(
    session: ClientSession,
    bookingId: Types.ObjectId,
  ): Promise<void> {
    const booking = await BookingModel.findOneAndUpdate(
      { _id: bookingId, inventoryReleased: false },
      { $set: { inventoryReleased: true } },
      { session, returnDocument: 'after' },
    ).lean();
    if (!booking) return;
    for (const item of booking.items) {
      await TicketTypeModel.updateOne(
        { _id: item.ticketTypeId, soldQuantity: { $gte: item.quantity } },
        { $inc: { soldQuantity: -item.quantity, availableQuantity: item.quantity } },
        { session },
      );
      await CustomerQuotaModel.updateOne(
        { userId: booking.userId, ticketTypeId: item.ticketTypeId, held: { $gte: item.quantity } },
        { $inc: { held: -item.quantity } },
        { session },
      );
    }
    await this.bookings.notifyChangedInSession(session, bookingId);
  }

  /** Derives booking/payment status from refunds: open → refund_pending, else by refunded amount. */
  private async syncBooking(session: ClientSession, bookingId: Types.ObjectId): Promise<void> {
    const booking = await BookingModel.findById(bookingId).session(session).lean();
    if (!booking) return;
    const open = await RefundModel.exists({ bookingId, openForBooking: true }).session(session);
    const refunded = booking.refundedAmount ?? 0;
    let status = booking.status;
    let paymentStatus = booking.paymentStatus;
    if (open) {
      paymentStatus = 'refund_pending';
      if (status !== 'cancelled') status = 'refund_pending';
    } else if (refunded >= booking.totalAmount && refunded > 0) {
      paymentStatus = 'refunded';
      if (status !== 'cancelled') status = 'refunded';
    } else if (refunded > 0) {
      paymentStatus = 'partially_refunded';
      if (status !== 'cancelled') status = 'partially_refunded';
    } else if (booking.needsReview) {
      // Paid without tickets (late payment): stays pending a refund until one succeeds.
      paymentStatus = 'refund_pending';
    } else if (['refund_pending', 'partially_refunded'].includes(status)) {
      status = 'confirmed';
      paymentStatus = 'paid';
    }
    if (status !== booking.status || paymentStatus !== booking.paymentStatus) {
      await BookingModel.updateOne(
        { _id: bookingId },
        { $set: { status, paymentStatus } },
        { session },
      );
    }
    await this.bookings.notifyChangedInSession(session, bookingId);
  }
}
