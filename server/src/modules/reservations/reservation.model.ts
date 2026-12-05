import { RESERVATION_STATUSES } from '@eventra/shared';
import { model, Schema, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

/**
 * A hold on tickets of ONE ticket type. Reservations made together in one
 * checkout share a `groupId` and an expiry. History is kept forever: expiry
 * and cancellation change the status and release inventory, they never delete.
 *
 * Status transitions (each a conditional update on the current status):
 *   active -> confirmed   (booking paid; inventory reserved -> sold)
 *   active -> expired     (expiry job or sweep; reserved -> available)
 *   active -> cancelled   (customer, or event cancellation; reserved -> available)
 */
const reservationSchema = new Schema(
  {
    reference: { type: String, required: true },
    groupId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    ticketTypeId: { type: Schema.Types.ObjectId, ref: 'TicketType', required: true },
    /** Snapshot of the ticket name at reservation time. */
    ticketName: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1, validate: Number.isInteger },
    /** Paise, snapshotted: later price changes never affect this hold. */
    unitPrice: { type: Number, required: true, min: 0, validate: Number.isInteger },
    totalAmount: { type: Number, required: true, min: 0, validate: Number.isInteger },
    currency: { type: String, enum: ['INR'], default: 'INR' },
    status: { type: String, enum: RESERVATION_STATUSES, default: 'active', required: true },
    expiresAt: { type: Date, required: true },
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking', default: null },
    /** Set exactly once, by the transaction that returned the held tickets. */
    releasedAt: { type: Date, default: null },
    confirmedAt: { type: Date, default: null },
    expiredAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: null, maxlength: 60 },
    /**
     * Set (true) on the group's first item while the group is active; the
     * partial unique index below allows one active checkout per user and event,
     * even when two requests race.
     */
    activeHold: { type: Boolean, default: undefined },
    /** Client retry key; stored on the group's first item only. */
    idempotencyKey: { type: String, default: undefined, maxlength: 100 },
  },
  { ...baseSchemaOptions, collection: 'reservations' },
);

reservationSchema.index({ reference: 1 }, { unique: true, name: 'reference_unique' });
reservationSchema.index({ groupId: 1 }, { name: 'group' });
reservationSchema.index({ userId: 1, createdAt: -1 }, { name: 'user_recent' });
// Expiry sweep: active holds past their expiry.
reservationSchema.index({ status: 1, expiresAt: 1 }, { name: 'status_expiry' });
// Event cancellation and reconciliation.
reservationSchema.index({ eventId: 1, status: 1 }, { name: 'event_status' });
// One active checkout per user and event; ticket-type deletion guard.
reservationSchema.index({ userId: 1, eventId: 1, status: 1 }, { name: 'user_event_status' });
reservationSchema.index({ ticketTypeId: 1, status: 1 }, { name: 'ticket_status' });
reservationSchema.index(
  { userId: 1, eventId: 1 },
  {
    unique: true,
    name: 'one_active_hold_per_event',
    partialFilterExpression: { activeHold: true },
  },
);
reservationSchema.index(
  { userId: 1, idempotencyKey: 1 },
  {
    unique: true,
    name: 'user_idempotency_unique',
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
);

export type Reservation = InferSchemaType<typeof reservationSchema>;
export const ReservationModel = model('Reservation', reservationSchema);

/**
 * Tickets a customer holds (active + confirmed) per ticket type, for the
 * per-customer purchase limit. Maintained in the same transactions as the
 * inventory, and incremented with a conditional update so two concurrent
 * checkouts by the same customer can't both slip under the limit.
 */
const customerQuotaSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    ticketTypeId: { type: Schema.Types.ObjectId, required: true },
    held: { type: Number, default: 0, min: 0 },
  },
  { ...baseSchemaOptions, collection: 'customer_ticket_quotas' },
);
customerQuotaSchema.index(
  { userId: 1, ticketTypeId: 1 },
  { unique: true, name: 'user_ticket_unique' },
);

export const CustomerQuotaModel = model('CustomerQuota', customerQuotaSchema);
