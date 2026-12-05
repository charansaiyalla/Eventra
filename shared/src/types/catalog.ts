import type { CategoryIcon, EventSort } from '../constants/catalog.js';
import type { EventLocationType, VenueFacility } from '../constants/locations.js';

/** Full category record (platform administration). */
export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  icon: CategoryIcon | null;
  imageUrl: string | null;
  parentId: string | null;
  isActive: boolean;
  isFeatured: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** What anyone may see about an active category. */
export interface PublicCategory {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  icon: CategoryIcon | null;
  imageUrl: string | null;
  parentId: string | null;
  isFeatured: boolean;
  children: PublicCategory[];
}

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

/**
 * A normalized event location. Offline / hybrid events carry an address;
 * online / hybrid events carry an online access description (the join link
 * itself is attendee-only and handled by later modules).
 */
export interface EventLocation {
  type: EventLocationType;
  venueId: string | null;
  venueName: string | null;
  addressLine: string | null;
  area: string | null;
  city: string | null;
  /** Matching key derived from `city`, e.g. "navi-mumbai". */
  cityKey: string | null;
  stateCode: string | null;
  state: string | null;
  countryCode: string | null;
  postalCode: string | null;
  formattedAddress: string | null;
  coordinates: GeoPoint | null;
  onlinePlatform: string | null;
}

export type EventLocationInput = Partial<
  Omit<EventLocation, 'cityKey' | 'state' | 'formattedAddress'>
> & { type: EventLocationType };

/** Public discovery filters (all optional). Prices are integer paise. */
export interface DiscoveryFilters {
  q?: string;
  category?: string;
  city?: string;
  countryCode?: string;
  from?: string;
  to?: string;
  type?: EventLocationType;
  minPrice?: number;
  maxPrice?: number;
  free?: boolean;
  available?: boolean;
  featured?: boolean;
  organizer?: string;
  sort?: EventSort;
  page?: number;
  limit?: number;
}

export interface Venue {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  /** Always a physical (`offline`) location. */
  location: EventLocation;
  capacity: number | null;
  facilities: VenueFacility[];
  contact: { name: string | null; email: string | null; phone: string | null };
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VenueInput {
  name: string;
  description?: string | null;
  location: EventLocationInput;
  capacity?: number | null;
  facilities?: VenueFacility[];
  contact?: Partial<Venue['contact']>;
}
