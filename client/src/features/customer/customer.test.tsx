import type { PublicEventSummary, WishlistItem } from '@eventra/shared';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { accountApi } from '@/features/account/api';
import { apiClient } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { testSession } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { customerApi } from './api';
import { WishlistButton } from './WishlistButton';

const card = (overrides: Partial<PublicEventSummary> = {}): PublicEventSummary => ({
  id: 'e1',
  slug: 'midnight-jazz',
  title: 'Midnight Jazz',
  summary: null,
  coverImageUrl: null,
  startsAt: '2026-12-24T14:30:00.000Z',
  endsAt: '2026-12-24T17:30:00.000Z',
  timezone: 'Asia/Kolkata',
  category: null,
  locationType: 'offline',
  city: 'Hyderabad',
  venueName: null,
  priceFrom: 49_900,
  priceTo: 49_900,
  currency: 'INR',
  available: true,
  isFeatured: false,
  organizer: { name: 'Midnight Sound', slug: 'midnight-sound', logoUrl: null, verified: false },
  ...overrides,
});

beforeEach(() => {
  useAuthStore.getState().setSession(testSession());
  vi.spyOn(accountApi, 'capabilities').mockResolvedValue({
    googleEnabled: false,
    avatarUploadsEnabled: false,
  });
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
});
afterEach(() => vi.restoreAllMocks());

describe('wishlist button', () => {
  it('toggles the saved state through the API', async () => {
    vi.spyOn(customerApi, 'wishlistStatus').mockResolvedValue([]);
    const save = vi.spyOn(customerApi, 'save').mockResolvedValue({ saved: true });
    renderRoutes(
      [{ path: '/', element: <WishlistButton eventId="e1" eventTitle="Midnight Jazz" /> }],
      '/',
    );

    const button = await screen.findByRole('button', { name: 'Save Midnight Jazz to wishlist' });
    await waitFor(() => expect(button).toHaveAttribute('aria-pressed', 'false'));
    await userEvent.click(button);
    await waitFor(() => expect(save).toHaveBeenCalledWith('e1'));
  });

  it('sends signed-out visitors to sign in and back', async () => {
    useAuthStore.getState().clear();
    vi.spyOn(customerApi, 'wishlistStatus');
    const { router } = renderRoutes(
      [
        {
          path: '/events/:slug',
          element: <WishlistButton eventId="e1" eventTitle="Midnight Jazz" />,
        },
        { path: '/login', element: <p>login</p> },
      ],
      '/events/midnight-jazz',
    );
    await userEvent.click(await screen.findByRole('button', { name: /Save Midnight Jazz/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toBe(
      `?next=${encodeURIComponent('/events/midnight-jazz')}`,
    );
    expect(customerApi.wishlistStatus).not.toHaveBeenCalled();
  });
});

describe('wishlist page', () => {
  it('lists saved events, explains cancelled ones and removes items', async () => {
    const items: WishlistItem[] = [
      {
        eventId: 'e1',
        addedAt: '2026-12-01T00:00:00.000Z',
        state: 'upcoming',
        title: 'Midnight Jazz',
        slug: 'midnight-jazz',
        event: card(),
      },
      {
        eventId: 'e2',
        addedAt: '2026-11-01T00:00:00.000Z',
        state: 'cancelled',
        title: 'Rain Fest',
        slug: 'rain-fest',
        event: null,
      },
    ];
    vi.spyOn(customerApi, 'wishlist').mockResolvedValue({
      items,
      pagination: { page: 1, limit: 12, totalItems: 2, totalPages: 1 },
    });
    const unsave = vi.spyOn(customerApi, 'unsave').mockResolvedValue({ saved: false });
    renderRoutes(routes, '/account/wishlist');

    expect(await screen.findByText('Midnight Jazz')).toBeInTheDocument();
    expect(screen.getByText('This event was cancelled')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove Rain Fest from wishlist' }));
    await waitFor(() => expect(unsave).toHaveBeenCalledWith('e2'));
  });

  it('shows an empty state', async () => {
    vi.spyOn(customerApi, 'wishlist').mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 12, totalItems: 0, totalPages: 1 },
    });
    renderRoutes(routes, '/account/wishlist');
    expect(await screen.findByText('Your wishlist is empty')).toBeInTheDocument();
  });
});

describe('customer dashboard', () => {
  it('shows real counts and honest empty booking sections', async () => {
    vi.spyOn(customerApi, 'dashboard').mockResolvedValue({
      wishlist: {
        count: 3,
        upcoming: [
          {
            eventId: 'e1',
            addedAt: '2026-12-01T00:00:00.000Z',
            state: 'upcoming',
            title: 'Midnight Jazz',
            slug: 'midnight-jazz',
            event: card(),
          },
        ],
      },
      upcomingBookings: [],
      recentActivity: [],
    });
    renderRoutes(routes, '/account');
    expect(await screen.findByRole('heading', { name: 'Hi, Asha' })).toBeInTheDocument();
    expect(await screen.findByText('Saved events')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('No upcoming bookings')).toBeInTheDocument();
    expect(screen.getByText('Midnight Jazz')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Wishlist' })[0]).toHaveAttribute(
      'href',
      '/account/wishlist',
    );
  });

  it('keeps the customer area behind sign-in', async () => {
    useAuthStore.getState().clear();
    const { router } = renderRoutes(routes, '/account/wishlist');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
  });
});
