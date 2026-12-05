import type { PublicEventSummary } from './event.js';

/** Where a saved event stands now (cancelled / archived events stay visible in the list). */
export type WishlistEventState = 'upcoming' | 'ended' | 'cancelled' | 'unavailable';

export interface WishlistItem {
  eventId: string;
  addedAt: string;
  state: WishlistEventState;
  title: string;
  slug: string;
  /** Full card data while the event is publicly listed; null otherwise. */
  event: PublicEventSummary | null;
}

export interface CustomerDashboard {
  wishlist: { count: number; upcoming: WishlistItem[] };
  /** Filled from real bookings (Module 17); empty until the customer books. */
  upcomingBookings: CustomerBookingSummary[];
  recentActivity: CustomerActivity[];
}

export interface CustomerBookingSummary {
  id: string;
  reference: string;
  eventTitle: string;
  eventSlug: string;
  startsAt: string;
  timezone: string;
  quantity: number;
  totalAmount: number;
  currency: string;
  status: string;
}

export interface CustomerActivity {
  type: string;
  label: string;
  at: string;
  href: string | null;
}
