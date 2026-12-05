import type { EventStatus, EventVisibility } from '../constants/events.js';

import type { EventLocation, EventLocationInput } from './catalog.js';

export interface EventImage {
  id: string;
  url: string | null;
  /** Small rendition for lists and editors. */
  thumbnailUrl: string | null;
  alt: string | null;
  width: number | null;
  height: number | null;
}

export interface EventPolicies {
  ageLimit: number | null;
  refundPolicyText: string | null;
  additionalInfo: string | null;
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
  policies?: Partial<EventPolicies>;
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
