import type { CustomerActivity, CustomerBookingSummary, CustomerDashboard } from '@eventra/shared';

import type { WishlistService } from './wishlist.service.js';

/** Supplies real bookings for the dashboard (registered by the bookings module). */
export interface DashboardBookingsProvider {
  upcoming(userId: string, limit: number): Promise<CustomerBookingSummary[]>;
  recentActivity(userId: string, limit: number): Promise<CustomerActivity[]>;
}

/**
 * The customer overview. Only real data: until the bookings module registers
 * a provider (or the customer books), booking sections are simply empty.
 */
export class DashboardService {
  private bookings: DashboardBookingsProvider | null = null;

  constructor(private readonly wishlist: WishlistService) {}

  registerBookingsProvider(provider: DashboardBookingsProvider): void {
    this.bookings = provider;
  }

  async get(userId: string): Promise<CustomerDashboard> {
    const [count, upcoming, upcomingBookings, recentActivity] = await Promise.all([
      this.wishlist.count(userId),
      this.wishlist.upcoming(userId, 4),
      this.bookings?.upcoming(userId, 5) ?? Promise.resolve([]),
      this.bookings?.recentActivity(userId, 8) ?? Promise.resolve([]),
    ]);
    return { wishlist: { count, upcoming }, upcomingBookings, recentActivity };
  }
}
