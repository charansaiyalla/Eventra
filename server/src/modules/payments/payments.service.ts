import { APP_NAME } from '@eventra/shared';
import type { Types } from 'mongoose';
import type { Logger } from 'pino';

import type { AppConfig } from '../../config/app.config.js';
import { runInTransaction } from '../../infrastructure/database/transaction.js';
import {
  PaymentProviderError,
  verifyCheckoutSignature,
  verifyWebhookSignature,
  type PaymentGateway,
  type ProviderPayment,
} from '../../infrastructure/payments/razorpay.js';
import { AppError } from '../../utils/app-error.js';
import { isDuplicateKey } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import { BookingModel } from '../bookings/booking.model.js';
import type { BookingsService } from '../bookings/bookings.service.js';
import { EventModel } from '../events/event.model.js';
import type { OutboxService } from '../outbox/outbox.service.js';
import { ReservationModel } from '../reservations/reservation.model.js';
import { UserModel } from '../users/user.model.js';

import {
  PAYMENT_STATUS_RANK,
  PaymentModel,
  WebhookEventModel,
  type PaymentRecord,
} from './payment.model.js';

type LeanPayment = PaymentRecord & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };

export interface PaymentOrderResponse {
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
  bookingId: string;
  reference: string;
  name: string;
  description: string;
  prefill: { name: string; email: string };
}

export interface PaymentResult {
  bookingId: string;
  bookingStatus: string;
  paymentStatus: string;
  /** `pending_verification`: we couldn't confirm with Razorpay yet; reconciliation will. */
  outcome: 'confirmed' | 'failed' | 'pending_verification' | 'needs_review' | 'unchanged';
}

/** Handles refund webhooks (registered by the refunds module). */
export type RefundWebhookHandler = (
  event: string,
  entity: Record<string, unknown>,
) => Promise<'processed' | 'ignored'>;

const STALE_CREATING_MS = 60_000;
const RECONCILE_AFTER_MS = 2 * 60_000;
const ABANDON_AFTER_MS = 30 * 60_000;

const disabled = () =>
  new AppError({
    statusCode: 503,
    code: 'PAYMENTS_DISABLED',
    message: 'Online payments are not available right now',
  });

/**
 * Razorpay payments.
 *
 * Only data fetched from Razorpay (with our secret) or delivered in a
 * signature-verified webhook can confirm a booking; the browser callback is
 * just a hint to look. Provider calls never happen inside a MongoDB
 * transaction. State only moves forward (`PAYMENT_STATUS_RANK`), so duplicate,
 * delayed or out-of-order events can't regress a payment. Follow-up actions
 * (emails, refunds) go through the transactional outbox.
 */
export class PaymentsService {
  private refundWebhookHandler: RefundWebhookHandler | null = null;

  constructor(
    private readonly config: AppConfig['payments'],
    private readonly gateway: PaymentGateway | null,
    private readonly bookings: BookingsService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly logger: Logger,
  ) {}

  get enabled(): boolean {
    return Boolean(this.gateway && this.config.razorpay);
  }

  get webhooksEnabled(): boolean {
    return Boolean(this.enabled && this.config.razorpay?.webhookSecret);
  }

  /** Exposed for the refunds module (it shares the gateway). */
  get paymentGateway(): PaymentGateway | null {
    return this.gateway;
  }

  registerRefundWebhookHandler(handler: RefundWebhookHandler): void {
    this.refundWebhookHandler = handler;
  }

  private requireGateway(): PaymentGateway {
    if (!this.gateway || !this.config.razorpay) throw disabled();
    return this.gateway;
  }

  // --- Creating the Razorpay order ---------------------------------------------------------

  async createOrder(
    userId: string,
    bookingId: string,
    context: RequestContext,
    now = new Date(),
  ): Promise<PaymentOrderResponse> {
    const gateway = this.requireGateway();
    const booking = await this.bookings.loadOwned(userId, bookingId);
    if (booking.status === 'confirmed')
      throw AppError.conflict('This booking is already paid', 'ALREADY_PAID');
    if (booking.status !== 'pending_payment' && booking.status !== 'payment_failed') {
      throw AppError.conflict('This booking can no longer be paid', 'BOOKING_NOT_PAYABLE');
    }
    if (booking.totalAmount <= 0)
      throw AppError.conflict('This booking has nothing to pay', 'BOOKING_NOT_PAYABLE');
    // Payment can only start while the tickets are still held.
    const reservations = await ReservationModel.find({ groupId: booking.reservationGroupId })
      .select('status expiresAt')
      .lean();
    if (
      reservations.length === 0 ||
      reservations.some((r) => r.status !== 'active' || r.expiresAt <= now)
    ) {
      throw new AppError({
        statusCode: 409,
        code: 'RESERVATION_EXPIRED',
        message: 'Your ticket hold has expired. Please reserve again.',
      });
    }
    const event = await EventModel.findById(booking.eventId).select('title status').lean();
    if (event?.status !== 'published') {
      throw new AppError({
        statusCode: 409,
        code: 'EVENT_NOT_ON_SALE',
        message: 'This event is no longer on sale',
      });
    }
    const user = await UserModel.findById(userId).select('name email').lean();

    const respond = (order: {
      providerOrderId: string;
      amount: number;
      currency: string;
    }): PaymentOrderResponse => ({
      keyId: gateway.keyId,
      orderId: order.providerOrderId,
      amount: order.amount,
      currency: order.currency,
      bookingId,
      reference: booking.reference,
      name: APP_NAME,
      description: event.title,
      prefill: { name: user?.name ?? '', email: user?.email ?? '' },
    });

    // Reuse the open order (retries, double clicks, a new attempt after a failure).
    const open = (await PaymentModel.findOne({
      bookingId: booking._id,
      openForBooking: true,
    }).lean()) as LeanPayment | null;
    if (open) {
      if (open.status === 'creating') {
        if (now.getTime() - open.createdAt.getTime() < STALE_CREATING_MS) {
          throw AppError.conflict(
            'A payment is being prepared. Try again in a moment.',
            'PAYMENT_IN_PROGRESS',
          );
        }
        await PaymentModel.updateOne(
          { _id: open._id, status: 'creating' },
          { $set: { status: 'creation_failed' }, $unset: { openForBooking: 1 } },
        );
      } else if (open.providerOrderId && open.amount === booking.totalAmount) {
        return respond({
          providerOrderId: open.providerOrderId,
          amount: open.amount,
          currency: open.currency,
        });
      } else {
        await PaymentModel.updateOne(
          { _id: open._id },
          { $set: { status: 'abandoned' }, $unset: { openForBooking: 1 } },
        );
      }
    }

    // The placeholder takes the per-booking lock BEFORE calling Razorpay.
    let placeholder: LeanPayment;
    try {
      const [doc] = await PaymentModel.create([
        {
          bookingId: booking._id,
          userId,
          organizationId: booking.organizationId,
          eventId: booking.eventId,
          amount: booking.totalAmount,
          currency: booking.currency,
          status: 'creating',
          openForBooking: true,
        },
      ]);
      placeholder = doc!.toObject();
    } catch (err) {
      if (isDuplicateKey(err, 'one_open_payment_per_booking')) {
        throw AppError.conflict(
          'A payment is being prepared. Try again in a moment.',
          'PAYMENT_IN_PROGRESS',
        );
      }
      throw err;
    }

    try {
      const order = await gateway.createOrder({
        amount: booking.totalAmount,
        currency: booking.currency,
        receipt: placeholder._id.toString(),
        notes: { bookingId, reference: booking.reference },
      });
      if (order.amount !== booking.totalAmount || order.currency !== booking.currency) {
        throw new PaymentProviderError('Razorpay order amount mismatch', false);
      }
      await PaymentModel.updateOne(
        { _id: placeholder._id },
        { $set: { status: 'created', providerOrderId: order.id } },
      );
      await this.audit.record({
        action: 'payment.order_created',
        actorUserId: userId,
        organizationId: booking.organizationId.toString(),
        target: { type: 'booking', id: bookingId },
        metadata: { orderId: order.id, amount: order.amount },
        context,
      });
      return respond({ providerOrderId: order.id, amount: order.amount, currency: order.currency });
    } catch (err) {
      await PaymentModel.updateOne(
        { _id: placeholder._id },
        { $set: { status: 'creation_failed' }, $unset: { openForBooking: 1 } },
      );
      this.logger.warn({ err, bookingId }, 'Could not create Razorpay order');
      throw new AppError({
        statusCode: 502,
        code: 'PAYMENT_PROVIDER_ERROR',
        message: 'We could not start the payment. Please try again.',
        cause: err,
      });
    }
  }

  // --- Checkout callback ---------------------------------------------------------------------

  async verifyCheckout(
    userId: string,
    input: { orderId: string; paymentId: string; signature: string },
    context: RequestContext,
  ): Promise<PaymentResult> {
    const gateway = this.requireGateway();
    const payment = (await PaymentModel.findOne({
      providerOrderId: input.orderId,
      userId,
    }).lean()) as LeanPayment | null;
    if (!payment) throw AppError.notFound('Payment not found', 'PAYMENT_NOT_FOUND');
    if (
      !verifyCheckoutSignature(
        this.config.razorpay!.keySecret,
        input.orderId,
        input.paymentId,
        input.signature,
      )
    ) {
      await this.audit.record({
        action: 'payment.signature_invalid',
        actorUserId: userId,
        organizationId: payment.organizationId.toString(),
        target: { type: 'booking', id: payment.bookingId.toString() },
        context,
      });
      throw AppError.badRequest('The payment could not be verified', 'INVALID_SIGNATURE');
    }
    await PaymentModel.updateOne({ _id: payment._id }, { $set: { signatureVerified: true } });

    // The signature proves the ids are genuine; the STATUS still comes from Razorpay.
    let entity: ProviderPayment;
    try {
      entity = await gateway.fetchPayment(input.paymentId);
    } catch (err) {
      this.logger.warn(
        { err, orderId: input.orderId },
        'Payment verification deferred to reconciliation',
      );
      await this.markVerificationPending(payment);
      return this.result(payment.bookingId, 'pending_verification');
    }
    if (entity.order_id !== input.orderId) {
      throw AppError.badRequest('This payment does not belong to this order', 'ORDER_MISMATCH');
    }
    const outcome = await this.applyProviderPayment(entity);
    return this.result(payment.bookingId, outcome);
  }

  /** Payment attempt known but not yet confirmed: block booking expiry until reconciled. */
  private async markVerificationPending(payment: LeanPayment): Promise<void> {
    if (PAYMENT_STATUS_RANK[payment.status] < PAYMENT_STATUS_RANK.pending) {
      await PaymentModel.updateOne(
        { _id: payment._id, status: { $in: ['created', 'failed'] } },
        { $set: { status: 'pending' } },
      );
    }
    await BookingModel.updateOne(
      { _id: payment.bookingId, status: { $in: ['pending_payment', 'payment_failed'] } },
      { $set: { paymentStatus: 'pending' } },
    );
  }

  private async result(
    bookingId: Types.ObjectId,
    outcome: PaymentResult['outcome'],
  ): Promise<PaymentResult> {
    const booking = await BookingModel.findById(bookingId).select('status paymentStatus').lean();
    return {
      bookingId: bookingId.toString(),
      bookingStatus: booking?.status ?? 'unknown',
      paymentStatus: booking?.paymentStatus ?? 'unknown',
      outcome,
    };
  }

  // --- Applying provider state (shared by callback, webhook and reconciliation) ------------

  /**
   * Applies one Razorpay payment entity to our records. Idempotent and
   * order-insensitive: older or duplicate information is ignored.
   */
  async applyProviderPayment(
    input: ProviderPayment,
    now = new Date(),
  ): Promise<PaymentResult['outcome']> {
    let entity = input;
    if (!entity.order_id) return 'unchanged';
    const payment = (await PaymentModel.findOne({
      providerOrderId: entity.order_id,
    }).lean()) as LeanPayment | null;
    if (!payment) return 'unchanged'; // not an Eventra order

    const current = payment.status;
    if (current === 'captured') {
      if (
        entity.status === 'captured' &&
        payment.providerPaymentId &&
        entity.id !== payment.providerPaymentId
      ) {
        // A second successful payment on the same order: refund it.
        await this.flagForRefund(payment, entity, 'duplicate_payment');
        return 'needs_review';
      }
      return 'unchanged';
    }

    if (entity.status === 'authorized') {
      if (entity.amount !== payment.amount || entity.currency !== payment.currency) {
        await this.flagMismatch(payment, entity);
        return 'needs_review';
      }
      try {
        entity = await this.requireGateway().capturePayment(
          entity.id,
          payment.amount,
          payment.currency,
        );
      } catch (err) {
        // Capture outcome unknown: record the authorization; reconciliation retries.
        this.logger.warn(
          { err, paymentId: entity.id },
          'Capture failed or uncertain; will reconcile',
        );
        await PaymentModel.updateOne(
          { _id: payment._id, status: { $in: ['created', 'pending', 'failed'] } },
          {
            $set: {
              status: 'authorized',
              providerPaymentId: entity.id,
              lastAttemptAt: entity.created_at,
            },
          },
        ).catch(() => undefined);
        await this.markVerificationPending(payment);
        return 'pending_verification';
      }
    }

    if (entity.status === 'captured') return this.applyCaptured(payment, entity, now);
    if (entity.status === 'failed') return this.applyFailed(payment, entity, now);
    return 'unchanged';
  }

  private async applyCaptured(
    payment: LeanPayment,
    entity: ProviderPayment,
    now: Date,
  ): Promise<PaymentResult['outcome']> {
    if (entity.amount !== payment.amount || entity.currency !== payment.currency) {
      await this.flagMismatch(payment, entity);
      return 'needs_review';
    }
    let outcome: PaymentResult['outcome'] = 'unchanged';
    let refundReason: string | null = null;
    await runInTransaction(async (session) => {
      const updated = await PaymentModel.updateOne(
        { _id: payment._id, status: { $ne: 'captured' } },
        {
          $set: {
            status: 'captured',
            providerPaymentId: entity.id,
            method: entity.method ?? null,
            capturedAt: now,
            lastAttemptAt: entity.created_at,
            failure: null,
          },
          $unset: { openForBooking: 1 },
        },
        { session },
      );
      if (updated.modifiedCount !== 1) return; // someone else applied it first
      const confirmation = await this.bookings.confirmPaidInSession(
        session,
        payment.bookingId,
        now,
      );
      if (confirmation === 'confirmed') {
        outcome = 'confirmed';
        await this.outbox.enqueue(
          session,
          'email.booking_confirmed',
          { bookingId: payment.bookingId.toString() },
          `booking-confirmed:${payment.bookingId.toString()}`,
        );
        await this.audit.record(
          {
            action: 'payment.captured',
            organizationId: payment.organizationId.toString(),
            target: { type: 'booking', id: payment.bookingId.toString() },
            metadata: { paymentId: entity.id, amount: entity.amount },
          },
          session,
        );
        return;
      }
      // Paid, but the booking can't be fulfilled (tickets gone, booking
      // cancelled, or already paid by another payment): never confirm; refund.
      refundReason =
        confirmation === 'already_confirmed' ? 'duplicate_payment' : 'inventory_unavailable';
      outcome = 'needs_review';
      const booking = await BookingModel.findById(payment.bookingId).session(session).lean();
      if (booking && confirmation !== 'already_confirmed') {
        const status = booking.status === 'cancelled' ? 'cancelled' : 'refund_pending';
        await BookingModel.updateOne(
          { _id: booking._id },
          {
            $set: {
              status,
              paymentStatus: 'refund_pending',
              needsReview: true,
              reviewReason: 'Payment received after the tickets became unavailable',
            },
          },
          { session },
        );
      }
      await PaymentModel.updateOne(
        { _id: payment._id },
        { $set: { needsReview: true, reviewReason: refundReason } },
        { session },
      );
      await this.outbox.enqueue(
        session,
        'refund.required',
        {
          paymentId: payment._id.toString(),
          bookingId: payment.bookingId.toString(),
          amount: entity.amount,
          reason: refundReason,
        },
        `refund-required:${entity.id}`,
      );
      await this.audit.record(
        {
          action: 'payment.needs_refund',
          organizationId: payment.organizationId.toString(),
          target: { type: 'booking', id: payment.bookingId.toString() },
          metadata: { paymentId: entity.id, reason: refundReason },
        },
        session,
      );
    });
    return outcome;
  }

  private async applyFailed(
    payment: LeanPayment,
    entity: ProviderPayment,
    now: Date,
  ): Promise<PaymentResult['outcome']> {
    const current = payment.status;
    // Ignore a failure older than what we know (another attempt is newer or succeeded).
    if (PAYMENT_STATUS_RANK[current] > PAYMENT_STATUS_RANK.failed) return 'unchanged';
    if (entity.created_at < payment.lastAttemptAt) return 'unchanged';
    let changed = false;
    await runInTransaction(async (session) => {
      const updated = await PaymentModel.updateOne(
        {
          _id: payment._id,
          status: { $in: ['created', 'pending', 'failed'] },
          lastAttemptAt: { $lte: entity.created_at },
        },
        {
          $set: {
            status: 'failed',
            providerPaymentId: null,
            failedAt: now,
            lastAttemptAt: entity.created_at,
            failure: {
              code: entity.error_code ?? null,
              description: entity.error_description?.slice(0, 300) ?? null,
              reason: entity.error_reason ?? null,
              source: entity.error_source ?? null,
            },
          },
        },
        { session },
      );
      if (updated.modifiedCount !== 1) return;
      changed = true;
      await BookingModel.updateOne(
        { _id: payment.bookingId, status: { $in: ['pending_payment', 'payment_failed'] } },
        { $set: { status: 'payment_failed', paymentStatus: 'failed' } },
        { session },
      );
      await this.outbox.enqueue(
        session,
        'email.payment_failed',
        { bookingId: payment.bookingId.toString() },
        `payment-failed:${entity.id}`,
      );
    });
    return changed ? 'failed' : 'unchanged';
  }

  private async flagMismatch(payment: LeanPayment, entity: ProviderPayment): Promise<void> {
    this.logger.error(
      { orderId: entity.order_id, expected: payment.amount, got: entity.amount },
      'Payment amount/currency mismatch',
    );
    await this.flagForRefund(payment, entity, 'amount_mismatch');
  }

  private async flagForRefund(
    payment: LeanPayment,
    entity: ProviderPayment,
    reason: string,
  ): Promise<void> {
    await runInTransaction(async (session) => {
      await PaymentModel.updateOne(
        { _id: payment._id },
        { $set: { needsReview: true, reviewReason: reason } },
        { session },
      );
      if (entity.status === 'captured') {
        await this.outbox.enqueue(
          session,
          'refund.required',
          {
            paymentId: payment._id.toString(),
            bookingId: payment.bookingId.toString(),
            providerPaymentId: entity.id,
            amount: entity.amount,
            reason,
          },
          `refund-required:${entity.id}`,
        );
      }
      await this.audit.record(
        {
          action: 'payment.flagged',
          organizationId: payment.organizationId.toString(),
          target: { type: 'booking', id: payment.bookingId.toString() },
          metadata: { paymentId: entity.id, reason },
        },
        session,
      );
    });
  }

  // --- Webhooks ------------------------------------------------------------------------------

  async handleWebhook(
    rawBody: Buffer | undefined,
    signature: string | undefined,
    eventId: string | undefined,
  ): Promise<'processed' | 'duplicate' | 'ignored'> {
    if (!this.webhooksEnabled) throw disabled();
    if (
      !rawBody ||
      !signature ||
      !verifyWebhookSignature(this.config.razorpay!.webhookSecret!, rawBody, signature)
    ) {
      this.logger.warn({ eventId }, 'Rejected Razorpay webhook with an invalid signature');
      throw AppError.badRequest('Invalid webhook signature', 'INVALID_SIGNATURE');
    }
    if (!eventId) throw AppError.badRequest('Missing event id', 'INVALID_WEBHOOK');
    const body = JSON.parse(rawBody.toString('utf8')) as {
      event?: string;
      payload?: {
        payment?: { entity?: ProviderPayment };
        refund?: { entity?: Record<string, unknown> };
      };
    };
    const event = body.event ?? 'unknown';
    const paymentEntity = body.payload?.payment?.entity;
    const refundEntity = body.payload?.refund?.entity;

    const existing = await WebhookEventModel.findOneAndUpdate(
      { providerEventId: eventId },
      {
        $setOnInsert: {
          providerEventId: eventId,
          event,
          summary: {
            orderId: paymentEntity?.order_id ?? null,
            paymentId: paymentEntity?.id ?? null,
            status: paymentEntity?.status ?? null,
            refundId: (refundEntity?.id as string | undefined) ?? null,
          },
          status: 'received',
        },
        $inc: { attempts: 1 },
      },
      { upsert: true, new: false },
    ).lean();
    if (existing && (existing.status === 'processed' || existing.status === 'ignored'))
      return 'duplicate';

    try {
      let status: 'processed' | 'ignored' = 'ignored';
      if (event.startsWith('payment.') || event === 'order.paid') {
        if (paymentEntity)
          status =
            (await this.applyProviderPayment(paymentEntity)) === 'unchanged'
              ? 'ignored'
              : 'processed';
      } else if (event.startsWith('refund.') && refundEntity && this.refundWebhookHandler) {
        status = await this.refundWebhookHandler(event, refundEntity);
      }
      await WebhookEventModel.updateOne(
        { providerEventId: eventId },
        { $set: { status, processedAt: new Date(), error: null } },
      );
      return status;
    } catch (err) {
      await WebhookEventModel.updateOne(
        { providerEventId: eventId },
        {
          $set: {
            status: 'failed',
            error: err instanceof Error ? err.message.slice(0, 500) : 'unknown',
          },
        },
      );
      throw err;
    }
  }

  // --- Reconciliation ------------------------------------------------------------------------

  /**
   * Asks Razorpay about open payments that haven't settled (missing or
   * delayed webhooks, uncertain responses, crashes after the provider
   * succeeded). Abandoned orders on expired bookings are closed so the
   * booking can expire normally.
   */
  async reconcile(now = new Date(), limit = 50): Promise<{ checked: number; changed: number }> {
    if (!this.gateway) return { checked: 0, changed: 0 };
    const open = (await PaymentModel.find({
      openForBooking: true,
      status: { $in: ['created', 'pending', 'authorized', 'failed'] },
      providerOrderId: { $type: 'string' },
      updatedAt: { $lte: new Date(now.getTime() - RECONCILE_AFTER_MS) },
      createdAt: { $gte: new Date(now.getTime() - 3 * 86_400_000) },
    })
      .sort({ updatedAt: 1 })
      .limit(limit)
      .lean()) as LeanPayment[];
    let changed = 0;
    for (const payment of open) {
      try {
        const attempts = await this.gateway.fetchOrderPayments(payment.providerOrderId!);
        for (const attempt of attempts.sort((a, b) => a.created_at - b.created_at)) {
          if ((await this.applyProviderPayment(attempt, now)) !== 'unchanged') changed += 1;
        }
        const fresh = await PaymentModel.findById(payment._id).lean();
        const booking = await BookingModel.findById(payment.bookingId)
          .select('expiresAt status paymentStatus')
          .lean();
        const stillOpen =
          fresh?.openForBooking && fresh.status !== 'captured' && fresh.status !== 'authorized';
        const unpaidAttempts = attempts.every(
          (a) => a.status === 'failed' || a.status === 'created',
        );
        if (
          stillOpen &&
          unpaidAttempts &&
          booking &&
          now.getTime() > booking.expiresAt.getTime() + ABANDON_AFTER_MS
        ) {
          await PaymentModel.updateOne(
            { _id: payment._id, openForBooking: true },
            { $set: { status: 'abandoned' }, $unset: { openForBooking: 1 } },
          );
          await BookingModel.updateOne(
            { _id: payment.bookingId, paymentStatus: 'pending' },
            { $set: { paymentStatus: attempts.length > 0 ? 'failed' : 'unpaid' } },
          );
        } else {
          await PaymentModel.updateOne({ _id: payment._id }, { $set: { lastReconciledAt: now } });
        }
      } catch (err) {
        this.logger.warn(
          { err, orderId: payment.providerOrderId },
          'Payment reconciliation failed; will retry',
        );
      }
    }
    return { checked: open.length, changed };
  }

  /** Customer's view of the latest payment for a booking (for polling after checkout). */
  async status(userId: string, bookingId: string): Promise<PaymentResult> {
    const booking = await this.bookings.loadOwned(userId, bookingId);
    return this.result(booking._id, 'unchanged');
  }

  /** Booking id -> its captured payment (refunds module). */
  async capturedPaymentFor(bookingId: Types.ObjectId): Promise<LeanPayment | null> {
    return await PaymentModel.findOne({ bookingId, status: 'captured' })
      .sort({ capturedAt: 1 })
      .lean();
  }
}
