import { BOOKING_STATUSES, COUPON_DISCOUNT_TYPES, PAYMENT_STATUSES } from '@eventra/shared';
import { model, Schema, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

const paise = { type: Number, required: true, min: 0, validate: Number.isInteger };

/**
 * A customer's booking. Every amount is integer paise and is SNAPSHOTTED at
 * checkout from the reservations (ticket names, prices, quantities) and the
 * coupon terms, so later ticket or coupon edits never change it.
 * Booking status and payment status are separate state machines.
 */
const bookingSchema = new Schema(
  {
    reference: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    /** One booking per reservation group (also makes checkout retries idempotent). */
    reservationGroupId: { type: Schema.Types.ObjectId, required: true },
    reservationIds: { type: [Schema.Types.ObjectId], required: true },
    items: {
      type: [
        new Schema(
          {
            ticketTypeId: { type: Schema.Types.ObjectId, ref: 'TicketType', required: true },
            ticketName: { type: String, required: true },
            ticketDescription: { type: String, default: null },
            quantity: { type: Number, required: true, min: 1 },
            unitPrice: paise,
            subtotal: paise,
          },
          { _id: false },
        ),
      ],
      required: true,
    },
    quantity: { type: Number, required: true, min: 1 },
    subtotal: paise,
    discount: paise,
    tax: paise,
    taxBps: { type: Number, default: 0 },
    totalAmount: paise,
    currency: { type: String, enum: ['INR'], default: 'INR' },
    coupon: {
      type: new Schema(
        {
          couponId: { type: Schema.Types.ObjectId, ref: 'Coupon', required: true },
          code: { type: String, required: true },
          discountType: { type: String, enum: COUPON_DISCOUNT_TYPES, required: true },
          discountValue: { type: Number, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    status: { type: String, enum: BOOKING_STATUSES, required: true },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, required: true },
    /** Amount refunded so far (paise); never exceeds the captured amount. */
    refundedAmount: { type: Number, default: 0, min: 0 },
    expiresAt: { type: Date, required: true },
    termsAcceptedAt: { type: Date, required: true },
    confirmedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    expiredAt: { type: Date, default: null },
    idempotencyKey: { type: String, default: undefined, maxlength: 100 },
    /** Sold tickets returned to inventory after a customer cancellation (exactly once). */
    inventoryReleased: { type: Boolean, default: false },
    /** Needs a human (e.g. paid after the tickets were sold to someone else). */
    needsReview: { type: Boolean, default: false },
    reviewReason: { type: String, default: null, maxlength: 200 },
    /** Set once every digital ticket for this booking exists (see digital-tickets). */
    ticketsIssuedAt: { type: Date, default: null },
  },
  { ...baseSchemaOptions, collection: 'bookings' },
);

bookingSchema.index({ reference: 1 }, { unique: true, name: 'reference_unique' });
bookingSchema.index({ reservationGroupId: 1 }, { unique: true, name: 'reservation_group_unique' });
bookingSchema.index({ userId: 1, createdAt: -1 }, { name: 'user_recent' });
bookingSchema.index({ eventId: 1, status: 1 }, { name: 'event_status' });
bookingSchema.index({ organizationId: 1, createdAt: -1 }, { name: 'org_recent' });
// Sales in the last N days (organizer dashboard, platform overview).
bookingSchema.index({ organizationId: 1, confirmedAt: -1 }, { name: 'org_confirmed' });
bookingSchema.index({ confirmedAt: -1 }, { name: 'confirmed_recent' });
bookingSchema.index({ status: 1, expiresAt: 1 }, { name: 'status_expiry' });
bookingSchema.index(
  { status: 1, ticketsIssuedAt: 1 },
  { name: 'tickets_pending', partialFilterExpression: { status: 'confirmed' } },
);
bookingSchema.index(
  { userId: 1, idempotencyKey: 1 },
  {
    unique: true,
    name: 'user_idempotency_unique',
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
);

export type BookingRecord = InferSchemaType<typeof bookingSchema>;
export const BookingModel = model('Booking', bookingSchema);
