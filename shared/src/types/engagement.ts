import type {
  CampaignAudience,
  CampaignStatus,
  NotificationType,
  ReportType,
  ReviewReportReason,
  ReviewStatus,
} from '../constants/engagement.js';
import type { DailyAmount } from './studio.js';

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  createdAt: string;
}

/**
 * Transactional messages (bookings, tickets, payments, refunds, cancellations)
 * are always delivered. Marketing email requires explicit consent (off by default).
 */
export interface NotificationPreferences {
  email: { marketing: boolean; reviews: boolean };
  inApp: { reviews: boolean };
  marketingConsentAt: string | null;
}

export interface Review {
  id: string;
  eventId: string;
  rating: number;
  title: string | null;
  body: string;
  authorName: string;
  createdAt: string;
  /** Present for the author and moderators. */
  status?: ReviewStatus;
}

export interface ReviewSummary {
  average: number | null;
  count: number;
  /** Count per star, index 0 = 1 star. */
  distribution: [number, number, number, number, number];
}

export interface MyReviewState {
  /** Only checked-in attendees may review. */
  eligible: boolean;
  reason: string | null;
  review: Review | null;
}

export interface ModerationReview extends Review {
  status: ReviewStatus;
  eventTitle: string;
  authorEmail: string;
  reportCount: number;
  reportReasons: ReviewReportReason[];
  moderationNote: string | null;
  moderatedAt: string | null;
}

export interface EventAnalytics {
  range: { from: string; to: string };
  totals: {
    views: number;
    uniqueVisitors: number;
    reservations: number;
    confirmedBookings: number;
    ticketsSold: number;
    /** confirmedBookings / uniqueVisitors, 0–1; null without visitors. */
    conversionRate: number | null;
  };
  dailyViews: DailyAmount[];
  dailyUniqueVisitors: DailyAmount[];
  dailyTicketsSold: DailyAmount[];
  topEvents: {
    eventId: string;
    title: string;
    views: number;
    uniqueVisitors: number;
    confirmedBookings: number;
    conversionRate: number | null;
  }[];
  ticketTypes: { name: string; sold: number }[];
  /** False when the caller lacks booking.read: sales figures are zero/empty. */
  includesSales: boolean;
}

export interface PlatformAnalytics {
  users: { total: number; newLast30Days: number; suspended: number };
  organizations: { total: number; pendingVerification: number; suspended: number };
  events: { published: number; draft: number; cancelled: number };
  commerce: {
    bookingsLast30Days: number;
    ticketsSoldLast30Days: number;
    capturedLast30Days: number;
    refundedLast30Days: number;
  };
  dailyCaptured: DailyAmount[];
  dailySignups: DailyAmount[];
}

export interface CouponPerformance {
  couponId: string;
  code: string;
  isActive: boolean;
  redemptions: number;
  discountGiven: number;
  /** Totals of confirmed bookings that used the coupon (paise). */
  bookingRevenue: number;
  limit: number | null;
}

export interface Campaign {
  id: string;
  name: string;
  subject: string;
  body: string;
  audience: CampaignAudience;
  eventId: string | null;
  eventTitle: string | null;
  status: CampaignStatus;
  recipientCount: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  createdAt: string;
  sentAt: string | null;
  completedAt: string | null;
}

export interface CampaignInput {
  name: string;
  subject: string;
  body: string;
  audience: CampaignAudience;
  eventId?: string | null;
}

export interface CampaignPreview {
  subject: string;
  html: string;
  text: string;
  /** Consenting, subscribed, active recipients right now. */
  eligibleRecipients: number;
  excludedNoConsent: number;
  excludedUnsubscribed: number;
}

export interface ReportDescriptor {
  type: ReportType;
  label: string;
  description: string;
  permission: string;
}
