import { model, Schema } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

/**
 * One row per (event, reporting day, pseudonymous visitor). `visitor` is
 * HMAC(server secret, day + browser random id), so it can't be reversed,
 * isn't linkable across days or events, and no IP address or user id is
 * stored. Rows expire after 35 days (only the daily totals are kept).
 */
const visitorDaySchema = new Schema(
  {
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    day: { type: String, required: true },
    visitor: { type: String, required: true },
    lastSeenAt: { type: Date, required: true },
  },
  { ...baseSchemaOptions, collection: 'event_visitor_days' },
);
visitorDaySchema.index(
  { eventId: 1, day: 1, visitor: 1 },
  { unique: true, name: 'visitor_unique' },
);
visitorDaySchema.index({ createdAt: 1 }, { name: 'ttl_35d', expireAfterSeconds: 35 * 86_400 });

export const EventVisitorDayModel = model('EventVisitorDay', visitorDaySchema);

/** Aggregated traffic per event and reporting day (Asia/Kolkata). Kept indefinitely. */
const dailyStatSchema = new Schema(
  {
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    day: { type: String, required: true },
    views: { type: Number, default: 0, min: 0 },
    uniqueVisitors: { type: Number, default: 0, min: 0 },
  },
  { ...baseSchemaOptions, collection: 'event_daily_stats' },
);
dailyStatSchema.index({ eventId: 1, day: 1 }, { unique: true, name: 'event_day_unique' });
dailyStatSchema.index({ organizationId: 1, day: 1 }, { name: 'org_day' });

export const EventDailyStatModel = model('EventDailyStat', dailyStatSchema);
