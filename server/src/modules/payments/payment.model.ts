import { model, Schema, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

export const PAYMENT_RECORD_STATUSES = [
  /** Placeholder while the Razorpay order is being created (holds the per-booking lock). */
  'creating',
  'creation_failed',
  /** Order exists; customer hasn't paid (yet). */
  'created',
  /** A payment attempt is known (callback received / authorized) but not captured. */
  'pending',
  'authorized',
  'captured',
  'failed',
  /** Never paid; superseded or abandoned after the booking expired. */
  'abandoned',
] as const;
export type PaymentRecordStatus = (typeof PAYMENT_RECORD_STATUSES)[number];

/** Monotonic progress: a stale (lower-rank) provider event never overwrites a newer state. */
export const PAYMENT_STATUS_RANK: Record<PaymentRecordStatus, number> = {
  creating: 0,
  creation_failed: 0,
  created: 1,
  abandoned: 1,
  failed: 2,
  pending: 2,
  authorized: 3,
  captured: 4,
};

/**
 * One Razorpay order for one booking. No card or credential data is ever
 * stored: only provider identifiers, amounts, status and failure codes.
 */
const paymentSchema = new Schema(
  {
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    provider: { type: String, enum: ['razorpay'], default: 'razorpay' },
    providerOrderId: { type: String, default: null },
    providerPaymentId: { type: String, default: null },
    /** Paise; must equal the booking total. */
    amount: { type: Number, required: true, min: 1, validate: Number.isInteger },
    currency: { type: String, enum: ['INR'], default: 'INR' },
    status: { type: String, enum: PAYMENT_RECORD_STATUSES, required: true },
    /** Exists only while this record is the booking's open payment (unique per booking). */
    openForBooking: { type: Boolean, default: undefined },
    method: { type: String, default: null, maxlength: 30 },
    signatureVerified: { type: Boolean, default: false },
    failure: {
      type: new Schema(
        {
          code: { type: String, default: null },
          description: { type: String, default: null, maxlength: 300 },
          reason: { type: String, default: null },
          source: { type: String, default: null },
        },
        { _id: false },
      ),
      default: null,
    },
    /** created_at (seconds) of the provider attempt last applied (ordering of attempts). */
    lastAttemptAt: { type: Number, default: 0 },
    capturedAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    /** Paise refunded and confirmed by Razorpay. */
    refundedAmount: { type: Number, default: 0, min: 0 },
    /**
     * Paise held by open refunds (requested / approved / processing). Every
     * refund reserves its amount with a conditional update that requires
     * refundedAmount + refundReserved + amount <= amount, so concurrent
     * refunds can never exceed what was captured.
     */
    refundReserved: { type: Number, default: 0, min: 0 },
    needsReview: { type: Boolean, default: false },
    reviewReason: { type: String, default: null, maxlength: 200 },
    lastReconciledAt: { type: Date, default: null },
  },
  { ...baseSchemaOptions, collection: 'payments' },
);

paymentSchema.index(
  { providerOrderId: 1 },
  {
    unique: true,
    name: 'order_unique',
    partialFilterExpression: { providerOrderId: { $type: 'string' } },
  },
);
paymentSchema.index(
  { providerPaymentId: 1 },
  {
    unique: true,
    name: 'payment_unique',
    partialFilterExpression: { providerPaymentId: { $type: 'string' } },
  },
);
paymentSchema.index({ bookingId: 1, createdAt: -1 }, { name: 'booking_recent' });
paymentSchema.index(
  { bookingId: 1 },
  {
    unique: true,
    name: 'one_open_payment_per_booking',
    partialFilterExpression: { openForBooking: true },
  },
);
paymentSchema.index({ status: 1, updatedAt: 1 }, { name: 'status_updated' });
// Organizer revenue (dashboard, finance) by capture date.
paymentSchema.index(
  { organizationId: 1, status: 1, capturedAt: -1 },
  { name: 'org_status_captured' },
);
// Super admin payment-exception queue.
paymentSchema.index(
  { needsReview: 1 },
  { name: 'needs_review', partialFilterExpression: { needsReview: true } },
);

export type PaymentRecord = InferSchemaType<typeof paymentSchema>;
export const PaymentModel = model('Payment', paymentSchema);

/**
 * Every webhook event we accepted (signature verified), keyed by Razorpay's
 * event id so a redelivered event is processed once.
 */
const webhookEventSchema = new Schema(
  {
    providerEventId: { type: String, required: true },
    event: { type: String, required: true },
    /** Only identifiers and status; never full payloads with customer data. */
    summary: { type: Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: ['received', 'processed', 'ignored', 'failed'],
      default: 'received',
    },
    attempts: { type: Number, default: 0 },
    error: { type: String, default: null, maxlength: 500 },
    processedAt: { type: Date, default: null },
  },
  { ...baseSchemaOptions, collection: 'payment_webhook_events' },
);
webhookEventSchema.index({ providerEventId: 1 }, { unique: true, name: 'event_unique' });
webhookEventSchema.index({ status: 1, createdAt: 1 }, { name: 'status_created' });

export const WebhookEventModel = model('PaymentWebhookEvent', webhookEventSchema);
