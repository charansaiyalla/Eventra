import type { MarketplaceHome, PublicEventSummary } from '@eventra/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { categoriesApi } from '@/features/catalog/api';
import { apiClient } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { testSession } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { marketplaceApi } from './api';
import { priceLabel } from './labels';

const card = (overrides: Partial<PublicEventSummary> = {}): PublicEventSummary => ({
  id: 'e1',
  slug: 'midnight-jazz',
  title: 'Midnight Jazz',
  summary: 'Live jazz',
  coverImageUrl: null,
  startsAt: '2026-12-24T14:30:00.000Z',
  endsAt: '2026-12-24T17:30:00.000Z',
  timezone: 'Asia/Kolkata',
  category: { name: 'Music', slug: 'music' },
  locationType: 'offline',
  city: 'Hyderabad',
  venueName: 'Lamakaan',
  priceFrom: 49_900,
  priceTo: 99_900,
  currency: 'INR',
  available: true,
  isFeatured: false,
  organizer: { name: 'Midnight Sound', slug: 'midnight-sound', logoUrl: null, verified: true },
  ...overrides,
});

const emptyHome: MarketplaceHome = {
  featured: [],
  trending: [],
  upcoming: [],
  cities: [],
  organizers: [],
};

beforeEach(() => {
  useAuthStore.getState().clear();
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
  vi.spyOn(categoriesApi, 'listPublic').mockResolvedValue([
    {
      id: 'c1',
      name: 'Music',
      slug: 'music',
      description: null,
      icon: 'music',
      imageUrl: null,
      parentId: null,
      isFeatured: true,
      children: [],
    },
  ]);
});
afterEach(() => vi.restoreAllMocks());

describe('homepage', () => {
  it('renders real marketplace data in each section', async () => {
    vi.spyOn(marketplaceApi, 'home').mockResolvedValue({
      featured: [
        card({ id: 'f1', slug: 'featured-show', title: 'Featured Show', isFeatured: true }),
      ],
      trending: [card({ id: 't1', slug: 'hot-show', title: 'Hot Show' })],
      upcoming: [card()],
      cities: [{ city: 'Hyderabad', cityKey: 'hyderabad', countryCode: 'IN', eventCount: 3 }],
      organizers: [
        {
          name: 'Midnight Sound',
          slug: 'midnight-sound',
          logoUrl: null,
          verified: true,
          upcomingEvents: 3,
        },
      ],
    });
    renderRoutes(routes, '/');

    expect(
      await screen.findByRole('heading', { name: 'Handpicked for this week' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Featured Show/ })[0]).toHaveAttribute(
      'href',
      '/events/featured-show',
    );
    expect(screen.getByRole('heading', { name: "What everyone's booking" })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Hyderabad\s*3/ })).toHaveAttribute(
      'href',
      '/events?city=Hyderabad',
    );
    expect(await screen.findByRole('link', { name: 'Music' })).toHaveAttribute(
      'href',
      '/events?category=music',
    );
    expect(screen.getByText('3 upcoming events')).toBeInTheDocument();
  });

  it('shows an empty state instead of fake events', async () => {
    vi.spyOn(marketplaceApi, 'home').mockResolvedValue(emptyHome);
    renderRoutes(routes, '/');
    expect(await screen.findByText('The stage is being set')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Coming up next' })).not.toBeInTheDocument();
  });

  it('sends searches to the explore page', async () => {
    vi.spyOn(marketplaceApi, 'home').mockResolvedValue(emptyHome);
    vi.spyOn(marketplaceApi, 'upcoming').mockResolvedValue([]);
    const { router } = renderRoutes(routes, '/');
    await userEvent.type(await screen.findByLabelText('Search events'), 'jazz');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/events'));
    expect(router.state.location.search).toBe('?q=jazz');
  });

  it('adapts navigation to the signed-in state', async () => {
    vi.spyOn(marketplaceApi, 'home').mockResolvedValue(emptyHome);
    renderRoutes(routes, '/');
    const nav = await screen.findByRole('navigation', { name: 'Primary' });
    for (const name of ['Home', 'Explore events', 'Categories', 'Cities']) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('shows the account menu when signed in', async () => {
    useAuthStore.getState().setSession(testSession());
    vi.spyOn(marketplaceApi, 'home').mockResolvedValue(emptyHome);
    renderRoutes(routes, '/');
    expect(await screen.findByRole('button', { name: /Account menu for/ })).toBeInTheDocument();
  });
});

describe('explore and browse', () => {
  it('filters upcoming events by city and category from the URL', async () => {
    const upcoming = vi.spyOn(marketplaceApi, 'upcoming').mockResolvedValue([card()]);
    renderRoutes(routes, '/events?city=Hyderabad&category=music');
    expect(await screen.findByText('Midnight Jazz')).toBeInTheDocument();
    expect(upcoming).toHaveBeenCalledWith(
      { city: 'Hyderabad', category: 'music', limit: 48 },
      expect.anything(),
    );
    expect(screen.getByRole('link', { name: 'Remove city Hyderabad' })).toHaveAttribute(
      'href',
      '/events?category=music',
    );
  });

  it('lists categories and cities', async () => {
    vi.spyOn(marketplaceApi, 'cities').mockResolvedValue([
      { city: 'Pune', cityKey: 'pune', countryCode: 'IN', eventCount: 1 },
    ]);
    renderRoutes(routes, '/cities');
    expect(await screen.findByRole('link', { name: /Pune/ })).toHaveAttribute(
      'href',
      '/events?city=Pune',
    );
  });
});

describe('price labels', () => {
  it('describes free, paid and unpriced events', () => {
    expect(priceLabel({ priceFrom: 49_900, priceTo: 99_900, currency: 'INR' })).toBe('From ₹499');
    expect(priceLabel({ priceFrom: 0, priceTo: 0, currency: 'INR' })).toBe('Free');
    expect(priceLabel({ priceFrom: null, priceTo: null, currency: 'INR' })).toBe('Tickets soon');
  });
});
