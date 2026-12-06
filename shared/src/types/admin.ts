import type {
  EventModerationPolicy,
  EventReportReason,
  EventReviewStatus,
  FeatureFlag,
  PlanLimitKey,
  ReviewModerationPolicy,
  SubscriptionStatus,
} from '../constants/admin.js';
import type { BookingStatus, PaymentStatus } from '../constants/commerce.js';
import type { EventStatus } from '../constants/events.js';
import type { PlatformRole, UserStatus } from './auth.js';
import type { PlatformAnalytics } from './engagement.js';
import type { OrganizationStatus, VerificationStatus } from './organization.js';

export interface PlatformSettings {
  maintenanceMode: boolean;
  maintenanceMessage: string | null;
  registrationOpen: boolean;
  eventModeration: EventModerationPolicy;
  reviewModeration: ReviewModerationPolicy;
  features: Record<FeatureFlag, boolean>;
  updatedAt: string | null;
}

/** What any visitor may know (banner, sign-up availability). */
export interface PlatformStatus {
  maintenanceMode: boolean;
  maintenanceMessage: string | null;
  registrationOpen: boolean;
  features: Record<FeatureFlag, boolean>;
}

export interface AdminDashboard extends PlatformAnalytics {
  queues: {
    pendingVerifications: number;
    pendingEventReviews: number;
    openEventReports: number;
    pendingReviewModeration: number;
    paymentExceptions: number;
    failedOutboxMessages: number;
  };
}

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  status: UserStatus;
  platformRole: PlatformRole;
  emailVerified: boolean;
  createdAt: string;
}

export interface AdminUserDetail extends AdminUserRow {
  suspendedAt: string | null;
  suspensionReason: string | null;
  activeSessions: number;
  memberships: {
    organizationId: string;
    organizationName: string;
    role: string;
    isOwner: boolean;
    status: string;
  }[];
  bookings: { total: number; confirmed: number };
  recentActivity: AdminAuditEntry[];
}

export interface AdminOrganizationRow {
  id: string;
  name: string;
  slug: string;
  status: OrganizationStatus;
  verificationStatus: VerificationStatus;
  submittedAt: string | null;
  members: number;
  events: number;
  plan: { key: string; name: string; status: SubscriptionStatus | null };
  createdAt: string;
}

export interface AdminOrganizationDetail extends AdminOrganizationRow {
  contactEmail: string | null;
  verification: {
    status: VerificationStatus;
    submittedAt: string | null;
    reviewedAt: string | null;
    rejectionReason: string | null;
    details: {
      legalName: string | null;
      registrationNumber: string | null;
      note: string | null;
    } | null;
  };
  owner: { id: string; name: string; email: string } | null;
  subscription: Subscription | null;
  usage: Record<PlanLimitKey, number>;
  recentActivity: AdminAuditEntry[];
}

export interface AdminEventRow {
  id: string;
  title: string;
  slug: string;
  status: EventStatus;
  organization: { id: string; name: string };
  startsAt: string | null;
  reviewStatus: EventReviewStatus;
  suspended: boolean;
  reportCount: number;
  ticketsSold: number;
  createdAt: string;
}

export interface AdminEventDetail extends AdminEventRow {
  reviewNote: string | null;
  suspensionReason: string | null;
  reports: {
    id: string;
    reason: EventReportReason;
    details: string | null;
    reporterEmail: string;
    createdAt: string;
  }[];
  history: AdminAuditEntry[];
}

export interface AdminAuditEntry {
  id: string;
  action: string;
  actor: { id: string; name: string; email: string } | null;
  organizationId: string | null;
  target: { type: string; id: string } | null;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  requestId: string | null;
  createdAt: string;
}

export interface Plan {
  id: string;
  key: string;
  name: string;
  description: string | null;
  /** Informational list price in paise (no automatic billing). */
  monthlyPrice: number;
  limits: Record<PlanLimitKey, number | null>;
  isDefault: boolean;
  isActive: boolean;
  subscribers: number;
}

export interface PlanInput {
  key: string;
  name: string;
  description?: string | null;
  monthlyPrice: number;
  limits: Record<PlanLimitKey, number | null>;
  isActive?: boolean;
}

export interface Subscription {
  id: string;
  organizationId: string;
  plan: { id: string; key: string; name: string };
  status: SubscriptionStatus;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  cancelledAt: string | null;
  note: string | null;
  updatedAt: string;
}

/** What an organization may do now (its plan, or the default plan). */
export interface Entitlements {
  plan: { key: string; name: string };
  status: SubscriptionStatus | null;
  limits: Record<PlanLimitKey, number | null>;
  usage: Record<PlanLimitKey, number>;
}

/** Read-only oversight rows. */
export interface OversightBooking {
  id: string;
  reference: string;
  organizationName: string;
  eventTitle: string;
  customerEmail: string;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  total: number;
  refundedAmount: number;
  needsReview: boolean;
  reviewReason: string | null;
  createdAt: string;
}

export interface OversightPayment {
  id: string;
  bookingReference: string;
  organizationName: string;
  status: string;
  amount: number;
  refundedAmount: number;
  method: string | null;
  providerPaymentId: string | null;
  needsReview: boolean;
  reviewReason: string | null;
  createdAt: string;
}

export interface OversightRefund {
  id: string;
  bookingReference: string;
  organizationName: string;
  status: string;
  reason: string;
  amount: number;
  providerRefundId: string | null;
  failure: string | null;
  createdAt: string;
}

export interface OversightTicket {
  ticketId: string;
  eventTitle: string;
  organizationName: string;
  holderEmail: string;
  status: string;
  checkedInAt: string | null;
  issuedAt: string;
}

export interface OversightCheckin {
  id: string;
  eventTitle: string;
  ticketId: string | null;
  result: string;
  method: string;
  staffName: string | null;
  createdAt: string;
}

export interface ReconciliationExceptions {
  paymentsNeedingReview: OversightPayment[];
  bookingsNeedingReview: OversightBooking[];
  failedRefunds: OversightRefund[];
  failedOutboxMessages: {
    id: string;
    type: string;
    attempts: number;
    lastError: string | null;
    updatedAt: string;
  }[];
}
