import { CHECKIN_METHODS, CHECKIN_RESULTS } from '@eventra/shared';
import { model, Schema, type InferSchemaType, type Types } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

/**
 * Append-only record of every verification attempt, manual check-in and
 * reversal at the door (accepted or not). Never updated or deleted by the
 * application: it is the audit trail for admissions and disputes.
 */
const checkinLogSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    /** Null when the scanned value matched no ticket. */
    ticket: { type: Schema.Types.ObjectId, ref: 'IssuedTicket', default: null },
    ticketId: { type: String, default: null },
    holderName: { type: String, default: null },
    result: { type: String, enum: CHECKIN_RESULTS, required: true },
    method: { type: String, enum: CHECKIN_METHODS, required: true },
    staffUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    staffName: { type: String, default: null },
    reason: { type: String, default: null, maxlength: 300 },
    requestId: { type: String, default: null, maxlength: 100 },
  },
  { ...baseSchemaOptions, collection: 'checkin_logs' },
);

checkinLogSchema.index({ eventId: 1, createdAt: -1 }, { name: 'event_recent' });
checkinLogSchema.index({ ticket: 1, createdAt: -1 }, { name: 'ticket_history' });
checkinLogSchema.index({ eventId: 1, result: 1, createdAt: -1 }, { name: 'event_result' });

export type CheckinLogRecord = InferSchemaType<typeof checkinLogSchema>;
export type LeanCheckinLog = CheckinLogRecord & { _id: Types.ObjectId; createdAt: Date };
export const CheckinLogModel = model('CheckinLog', checkinLogSchema);
