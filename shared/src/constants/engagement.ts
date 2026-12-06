// --- Notifications ----------------------------------------------------------------------

export const NOTIFICATION_TYPES = [
  'booking_confirmed',
  'tickets_issued',
  'payment_failed',
  'refund_update',
  'event_cancelled',
  'review_published',
  'review_rejected',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

// --- Reviews ----------------------------------------------------------------------------

export const REVIEW_STATUSES = ['pending', 'published', 'hidden', 'rejected'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const REVIEW_LIMITS = { titleMax: 100, bodyMin: 10, bodyMax: 2000, noteMax: 300 } as const;
export const REVIEW_REPORT_REASONS = ['spam', 'offensive', 'off_topic', 'fake', 'other'] as const;
export type ReviewReportReason = (typeof REVIEW_REPORT_REASONS)[number];

// --- Marketing --------------------------------------------------------------------------

export const CAMPAIGN_STATUSES = ['draft', 'sending', 'sent', 'failed', 'cancelled'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];
/** event_attendees: confirmed ticket holders of one event; past_customers: anyone who booked with the organization. */
export const CAMPAIGN_AUDIENCES = ['event_attendees', 'past_customers'] as const;
export type CampaignAudience = (typeof CAMPAIGN_AUDIENCES)[number];
export const CAMPAIGN_LIMITS = { subjectMax: 120, bodyMax: 5000, sendsPerDay: 3 } as const;

// --- Reports ----------------------------------------------------------------------------

export const REPORT_TYPES = ['sales', 'attendees', 'checkins', 'coupons'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
