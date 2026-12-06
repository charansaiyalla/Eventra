// --- Platform settings -------------------------------------------------------------------

/** none: organizers publish freely; pre_publish: a super admin approves events before they can go live. */
export const EVENT_MODERATION_POLICIES = ['none', 'pre_publish'] as const;
export type EventModerationPolicy = (typeof EVENT_MODERATION_POLICIES)[number];

/** pre: reviews wait for a moderator; post: published at once, moderated afterwards. */
export const REVIEW_MODERATION_POLICIES = ['pre', 'post'] as const;
export type ReviewModerationPolicy = (typeof REVIEW_MODERATION_POLICIES)[number];

export const FEATURE_FLAGS = ['reviews', 'campaigns', 'analyticsTracking'] as const;
export type FeatureFlag = (typeof FEATURE_FLAGS)[number];

// --- Event moderation ---------------------------------------------------------------------

export const EVENT_REVIEW_STATUSES = [
  'not_required',
  'pending',
  'approved',
  'changes_requested',
  'rejected',
] as const;
export type EventReviewStatus = (typeof EVENT_REVIEW_STATUSES)[number];

export const EVENT_REPORT_REASONS = [
  'scam',
  'inappropriate',
  'misleading',
  'duplicate',
  'other',
] as const;
export type EventReportReason = (typeof EVENT_REPORT_REASONS)[number];

export const EVENT_MODERATION_ACTIONS = [
  'approve',
  'reject',
  'request_changes',
  'unpublish',
  'suspend',
  'restore',
] as const;
export type EventModerationAction = (typeof EVENT_MODERATION_ACTIONS)[number];

// --- Plans & subscriptions ------------------------------------------------------------------

/** No automatic billing exists: states are set by super admins (and the expiry sweep). */
export const SUBSCRIPTION_STATUSES = [
  'trial',
  'active',
  'past_due',
  'cancelled',
  'expired',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
/** Statuses in which the plan's limits apply; otherwise the default plan's limits do. */
export const ENTITLED_SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = [
  'trial',
  'active',
  'past_due',
];

export const PLAN_LIMIT_KEYS = [
  'maxPublishedEvents',
  'maxTeamMembers',
  'maxCampaignsPerMonth',
] as const;
export type PlanLimitKey = (typeof PLAN_LIMIT_KEYS)[number];

export const ORGANIZATION_VERIFICATION_DECISIONS = ['approve', 'reject', 'request_info'] as const;
export type OrganizationVerificationDecision = (typeof ORGANIZATION_VERIFICATION_DECISIONS)[number];

export const ADMIN_REASON_MAX = 500;
