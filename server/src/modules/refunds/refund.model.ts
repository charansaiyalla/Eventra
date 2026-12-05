import { REFUND_REASONS, REFUND_STATUSES } from '@eventra/shared';
import { model, Schema, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

/**
 * A refund of (part of) a captured payment.
 *
 *   requested ─approve─▶ approved ─▶ processing ─▶ succeeded
 *       └─reject─▶ rejected            └──────────▶ failed (balance released; can be retried as a new refund)
 *
 * `succeeded` is set only when Razorpay reports the refund processed (webhook
 * or reconciliation), never just because we asked for it.
 */
const refundSchema = new Schema(
  {
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking', required: true },
    /** Our Payment record; null for refunds of untracked duplicate payments. */
    paymentId: { type: Schema.Types.ObjectId, ref: 'Payment', default: null },
    providerPaymentId: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    /** Paise. */
    amount: { type: Number, required: true, min: 1, validate: Number.isInteger },
    currency: { type: String, enum: ['INR'], default: 'INR' },
    reason: { type: String, enum: REFUND_REASONS, required: true },
    customerNote: { type: String, default: null, maxlength: 500 },
    /** Whether `amount` is held in the payment's `refundReserved`. */
    reserved: { type: Boolean, default: true },
    status: { type: String, enum: REFUND_STATUSES, required: true },
    /** Exists only while open; one open refund per booking (unique partial index). */
    openForBooking: { type: Boolean, default: undefined },
    providerRefundId: { type: String, default: null },
    providerStatus: { type: String, default: null },
    initiatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    approvedAt: { type: Date, default: null },
    rejectedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    rejectedAt: { type: Date, default: null },
    rejectionReason: { type: String, default: null, maxlength: 500 },
    failure: {
      type: new Schema(
        {
          code: { type: String, default: null },
          description: { type: String, default: null, maxlength: 300 },
        },
        { _id: false },
      ),
      default: null,
    },
    attempts: { type: Number, default: 0 },
    lastAttemptAt: { type: Date, default: null },
    processedAt: { type: Date, default: null },
    /** Return the sold tickets to inventory when this refund completes. */
    releaseInventory: { type: Boolean, default: false },
  },
  { ...baseSchemaOptions, collection: 'refunds' },
);

refundSchema.index({ bookingId: 1, createdAt: -1 }, { name: 'booking_recent' });
refundSchema.index({ organizationId: 1, status: 1, createdAt: -1 }, { name: 'org_status_recent' });
refundSchema.index({ userId: 1, createdAt: -1 }, { name: 'user_recent' });
refundSchema.index({ status: 1, updatedAt: 1 }, { name: 'status_updated' });
refundSchema.index(
  { providerRefundId: 1 },
  {
    unique: true,
    name: 'provider_refund_unique',
    partialFilterExpression: { providerRefundId: { $type: 'string' } },
  },
);
// No duplicate concurrent refunds for one booking (double clicks, races).
refundSchema.index(
  { bookingId: 1 },
  {
    unique: true,
    name: 'one_open_refund_per_booking',
    partialFilterExpression: { openForBooking: true },
  },
);

export type RefundRecord = InferSchemaType<typeof refundSchema>;
export const RefundModel = model('Refund', refundSchema);
