import type { EventStatus, EventVisibility } from '../constants/events.js';

import type { PaginationMeta } from './api.js';
import type { EventLocation, EventLocationInput } from './catalog.js';
import type { PublicOrganization } from './organization.js';
import type { PublicTicketType } from './ticket.js';

export interface EventImage {
  id: string;
  url: string | null;
  /** Small rendition for lists and editors. */
  thumbnailUrl: string | null;
  alt: string | null;
  width: number | null;
  height: number | null;
}

/**
 * Per-event cancellation rules, set by the organizer and enforced by the API.
 * Tiers: the first tier whose `hoursBeforeStart` the request still meets
 * applies (e.g. 168h -> 100%, 48h -> 50%). No tiers or not allowed = no
 * customer cancellations (organizer-initiated refunds are always possible).
 */
export interface RefundRules {
  allowCancellation: boolean;
  requiresApproval: boolean;
  tiers: { hoursBeforeStart: number; refundBps: number }[];
}

export interface EventPolicies {
  ageLimit: number | null;
  refundPolicyText: string | null;
  additionalInfo: string | null;
  refundRules: RefundRules;
}

export interface EventPricingSummary {
  currency: string;
  /** Cheapest on-sale ticket in paise (null when no tickets are configured). */
  minPrice: number | null;
  maxPrice: number | null;
  /** Any ticket currently purchasable. */
  available: boolean;
}

/** The organizer's full view of an event. */
export interface OrganizerEvent {
  id: string;
  organizationId: string;
  title: string;
  slug: string;
  summary: string | null;
  description: string | null;
  category: { id: string; name: string; slug: string; isActive: boolean } | null;
  subcategory: { id: string; name: string; slug: string; isActive: boolean } | null;
  tags: string[];
  startsAt: string | null;
  endsAt: string | null;
  timezone: string;
  salesStartAt: string | null;
  salesEndAt: string | null;
  location: EventLocation | null;
  coverImage: EventImage | null;
  gallery: EventImage[];
  policies: EventPolicies;
  visibility: EventVisibility;
  status: EventStatus;
  isFeatured: boolean;
  pricing: EventPricingSummary;
  publishedAt: string | null;
  cancellation: { reason: string; cancelledAt: string; cancelledBy: string | null } | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Optimistic-concurrency token; send back as `expectedVersion` on update. */
  version: number;
}

/** Row in the organizer's event list. */
export interface OrganizerEventSummary {
  id: string;
  title: string;
  slug: string;
  status: EventStatus;
  startsAt: string | null;
  timezone: string;
  city: string | null;
  locationType: EventLocation['type'] | null;
  coverImageUrl: string | null;
  updatedAt: string;
}

export interface EventInput {
  title?: string;
  summary?: string | null;
  description?: string | null;
  categoryId?: string | null;
  subcategoryId?: string | null;
  tags?: string[];
  startsAt?: string | null;
  endsAt?: string | null;
  timezone?: string;
  salesStartAt?: string | null;
  salesEndAt?: string | null;
  location?: EventLocationInput | null;
  policies?: Partial<Omit<EventPolicies, 'refundRules'>> & { refundRules?: RefundRules };
  visibility?: EventVisibility;
}

export interface PublishIssue {
  field: string;
  message: string;
}

export interface PublishReadiness {
  ready: boolean;
  issues: PublishIssue[];
  /** Non-blocking advice (e.g. no cover image). */
  warnings: PublishIssue[];
}

/** Public event card data. Only explicitly public fields; never drafts or internal state. */
export interface PublicEventSummary {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  coverImageUrl: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  category: { name: string; slug: string } | null;
  locationType: 'offline' | 'online' | 'hybrid';
  city: string | null;
  venueName: string | null;
  /** Cheapest / dearest visible ticket in paise (null when none). */
  priceFrom: number | null;
  priceTo: number | null;
  currency: string;
  available: boolean;
  isFeatured: boolean;
  organizer: PublicOrganizerRef;
}

export interface PublicOrganizerRef {
  name: string;
  /** Null when the organization keeps its profile private. */
  slug: string | null;
  logoUrl: string | null;
  verified: boolean;
}

export interface MarketplaceCity {
  city: string;
  cityKey: string;
  countryCode: string | null;
  eventCount: number;
}

export interface OrganizerHighlight extends PublicOrganizerRef {
  upcomingEvents: number;
}

export interface MarketplaceHome {
  featured: PublicEventSummary[];
  trending: PublicEventSummary[];
  upcoming: PublicEventSummary[];
  cities: MarketplaceCity[];
  organizers: OrganizerHighlight[];
}

/** Everything the public event page shows. Published (or cancelled, for ticket holders) events only. */
export interface PublicEventDetail extends Omit<PublicEventSummary, 'organizer'> {
  description: string | null;
  tags: string[];
  subcategory: { name: string; slug: string } | null;
  coverImage: EventImage | null;
  gallery: EventImage[];
  location: EventLocation;
  policies: EventPolicies;
  status: 'published' | 'cancelled';
  cancellationReason: string | null;
  /** True once the event has ended (page stays reachable, nothing is on sale). */
  ended: boolean;
  tickets: PublicTicketType[];
  organizer: PublicOrganizerRef & { description: string | null };
}

export interface PaginatedResult<T> {
  items: T[];
  pagination: PaginationMeta;
}

export interface OrganizerProfile {
  organization: PublicOrganization;
  upcomingEvents: PublicEventSummary[];
  upcomingCount: number;
}
