import type { AiMarketingKind, AiTone } from '../constants/ai.js';

/** Every AI response that drafts content: the organizer must review it before using it. */
export interface AiDraftMeta {
  requiresReview: true;
  /** Claims found in the draft that aren't in the supplied details (prices, dates, links, urgency…). */
  warnings: string[];
  model: string;
  generatedAt: string;
}

export interface EventDescriptionInput {
  title: string;
  category?: string | null;
  eventType?: string | null;
  audience?: string | null;
  location?: string | null;
  dateTime?: string | null;
  activities?: string | null;
  highlights?: string | null;
  tone: AiTone;
  language: string;
  context?: string | null;
}

export interface EventDescriptionDraft extends AiDraftMeta {
  summary: string;
  description: string;
  highlights: string[];
  sellingPoints: string[];
  tags: string[];
  socialPost: string;
}

export interface MarketingCopyInput {
  kind: AiMarketingKind;
  eventId?: string | null;
  audience?: string | null;
  tone: AiTone;
  platform?: string | null;
  objective?: string | null;
  variations: number;
}

export interface MarketingCopyDraft extends AiDraftMeta {
  variations: { title: string | null; body: string }[];
  notes: string | null;
}

/** Actual numbers from Eventra, separate from the AI's interpretation of them. */
export interface InsightMetrics {
  range: { from: string; to: string };
  views: number;
  uniqueVisitors: number;
  checkoutsStarted: number;
  confirmedBookings: number;
  ticketsSold: number;
  conversionRate: number | null;
  ticketTypes: { name: string; sold: number }[];
  events: { title: string; views: number; bookings: number; conversionRate: number | null }[];
  finance: { captured: number; refunded: number; net: number } | null;
  refundCount: number | null;
  coupons: { code: string; redemptions: number; discountGiven: number }[] | null;
  checkin: { admissible: number; checkedIn: number } | null;
}

export interface SalesInsights {
  metrics: InsightMetrics;
  /** False when there is too little data for meaningful interpretation (no AI call is made). */
  sufficientData: boolean;
  interpretation: {
    headline: string;
    observations: { title: string; detail: string; metrics: string[] }[];
    suggestions: { title: string; detail: string }[];
    caveats: string[];
  } | null;
  generatedAt: string;
  cached: boolean;
  model: string | null;
  /** When AI interpretation failed or isn't configured; metrics are still real. */
  aiUnavailableReason: string | null;
}

export interface RecommendedEvent {
  id: string;
  slug: string;
  title: string;
  startsAt: string | null;
  timezone: string;
  city: string | null;
  categoryName: string | null;
  coverImageUrl: string | null;
  priceFrom: number | null;
  currency: string;
  reasons: string[];
}

export interface SupportAnswer {
  /** AI-written general guidance (or a knowledge-base article when AI is unavailable). */
  answer: string;
  source: 'ai' | 'knowledge_base';
  /** Account facts read by Eventra's backend for the signed-in user (never AI-generated). */
  accountFacts: string[];
  links: { label: string; path: string }[];
  escalate: boolean;
  escalation: string | null;
}

export interface AiUsageSummary {
  usedToday: number;
  dailyLimit: number;
  configured: boolean;
}

export interface AdminAiUsage {
  range: { from: string; to: string };
  totals: {
    requests: number;
    succeeded: number;
    failed: number;
    inputTokens: number;
    outputTokens: number;
    costMicroUsd: number;
  };
  byFeature: { feature: string; requests: number; costMicroUsd: number }[];
  byModel: { model: string; requests: number; costMicroUsd: number }[];
  byStatus: { status: string; requests: number }[];
  topOrganizations: {
    organizationId: string;
    name: string;
    requests: number;
    costMicroUsd: number;
  }[];
  configured: boolean;
  model: string | null;
}
