import { ISSUED_TICKET_STATUSES } from '@eventra/shared';
import { model, Schema, type InferSchemaType, type Types } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

/**
 * One admission: a confirmed booking of quantity N produces N tickets
 * (sequence 1..N per booking item order). Event, ticket and holder details are
 * SNAPSHOTTED at issue, so later edits never change a ticket.
 *
 * The QR credential is never stored: only `credentialNonce` (random) and the
 * SHA-256 `credentialHash` of the token derived from it with the server-side
 * TICKET_QR_SECRET. A database leak alone can't mint scannable codes, and
 * scanners look tickets up by hash.
 */
const issuedTicketSchema = new Schema(
  {
    ticketId: { type: String, required: true },
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking', required: true },
    bookingReference: { type: String, required: true },
    sequence: { type: Number, required: true, min: 1 },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    ticketTypeId: { type: Schema.Types.ObjectId, ref: 'TicketType', required: true },
    snapshot: {
      type: new Schema(
        {
          ticketName: { type: String, required: true },
          eventTitle: { type: String, required: true },
          eventSlug: { type: String, required: true },
          startsAt: { type: Date, default: null },
          endsAt: { type: Date, default: null },
          timezone: { type: String, required: true },
          venueName: { type: String, default: null },
          address: { type: String, default: null },
          online: { type: Boolean, default: false },
          holderName: { type: String, required: true },
          holderEmail: { type: String, required: true },
          price: { type: Number, required: true, min: 0, validate: Number.isInteger },
          currency: { type: String, required: true },
        },
        { _id: false },
      ),
      required: true,
    },
    credentialNonce: { type: String, required: true, select: false },
    credentialHash: { type: String, required: true, select: false },
    status: { type: String, enum: ISSUED_TICKET_STATUSES, default: 'valid' },
    issuedAt: { type: Date, required: true },
    checkedInAt: { type: Date, default: null },
    checkedInBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    cancelledAt: { type: Date, default: null },
    refundedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    revokedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    revocationReason: { type: String, default: null, maxlength: 300 },
  },
  { ...baseSchemaOptions, collection: 'tickets' },
);

issuedTicketSchema.index({ ticketId: 1 }, { unique: true, name: 'ticket_id_unique' });
issuedTicketSchema.index({ credentialHash: 1 }, { unique: true, name: 'credential_hash_unique' });
// Idempotent issuance: a retried confirmation can never create a second ticket N.
issuedTicketSchema.index(
  { bookingId: 1, sequence: 1 },
  { unique: true, name: 'booking_sequence_unique' },
);
issuedTicketSchema.index({ userId: 1, 'snapshot.startsAt': 1 }, { name: 'user_starts' });
issuedTicketSchema.index({ eventId: 1, status: 1 }, { name: 'event_status' });
issuedTicketSchema.index(
  { organizationId: 1, eventId: 1, issuedAt: -1 },
  { name: 'org_event_recent' },
);

export type IssuedTicketRecord = InferSchemaType<typeof issuedTicketSchema>;
export type LeanIssuedTicket = IssuedTicketRecord & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};
export const IssuedTicketModel = model('IssuedTicket', issuedTicketSchema);
