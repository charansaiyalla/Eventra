import { TICKET_KINDS, TICKET_LIMITS, TICKET_STATUSES, TICKET_VISIBILITIES } from '@eventra/shared';
import { model, Schema, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

const quantity = { type: Number, required: true, min: 0, validate: Number.isInteger };

/**
 * General-admission ticket type with its inventory.
 *
 * Invariant (enforced by every write, see tickets.service / reservations):
 *   capacity = availableQuantity + reservedQuantity + soldQuantity, all >= 0.
 * Inventory moves only through conditional atomic updates that keep the sum.
 */
const ticketTypeSchema = new Schema(
  {
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, default: null, maxlength: 500 },
    kind: { type: String, enum: TICKET_KINDS, default: 'general' },
    /** Integer paise. */
    price: {
      type: Number,
      required: true,
      min: 0,
      max: TICKET_LIMITS.maxPricePaise,
      validate: Number.isInteger,
    },
    currency: { type: String, enum: ['INR'], default: 'INR' },
    capacity: { ...quantity, max: TICKET_LIMITS.maxCapacity },
    availableQuantity: quantity,
    reservedQuantity: { ...quantity, default: 0 },
    soldQuantity: { ...quantity, default: 0 },
    salesStartAt: { type: Date, default: null },
    salesEndAt: { type: Date, default: null },
    minPerOrder: { type: Number, default: 1, min: 1, max: TICKET_LIMITS.maxPerOrder },
    maxPerOrder: { type: Number, default: 10, min: 1, max: TICKET_LIMITS.maxPerOrder },
    perCustomerLimit: { type: Number, default: null, min: 1 },
    visibility: { type: String, enum: TICKET_VISIBILITIES, default: 'visible' },
    status: { type: String, enum: TICKET_STATUSES, default: 'active' },
    displayOrder: { type: Number, default: 0, min: 0 },
    revision: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { ...baseSchemaOptions, collection: 'ticket_types' },
);

ticketTypeSchema.index({ eventId: 1, displayOrder: 1, _id: 1 }, { name: 'event_order' });
ticketTypeSchema.index(
  { eventId: 1, name: 1 },
  { unique: true, name: 'event_name_unique', collation: { locale: 'en', strength: 2 } },
);
ticketTypeSchema.index({ organizationId: 1, eventId: 1 }, { name: 'org_event' });

export type TicketTypeRecord = InferSchemaType<typeof ticketTypeSchema>;
export const TicketTypeModel = model('TicketType', ticketTypeSchema);
