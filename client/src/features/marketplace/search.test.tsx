import type { OrganizerProfile, PublicEventDetail, PublicEventSummary } from '@eventra/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { categoriesApi } from '@/features/catalog/api';
import { engagementApi } from '@/features/engagement/api';
import { apiClient } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { renderRoutes } from '@/test/render';

import { marketplaceApi } from './api';
import { mapUrl } from './labels';
import { datePreset, filtersFromParams, paramsFromFilters } from './search-params';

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
  priceTo: 49_900,
  currency: 'INR',
  available: true,
  isFeatured: false,
  organizer: { name: 'Midnight Sound', slug: 'midnight-sound', logoUrl: null, verified: true },
  ...overrides,
});

const page = (items: PublicEventSummary[], totalItems = items.length) => ({
  items,
  pagination: { page: 1, limit: 12, totalItems, totalPages: Math.ceil(totalItems / 12) || 1 },
});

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
  vi.spyOn(marketplaceApi, 'cities').mockResolvedValue([]);
});
afterEach(() => vi.restoreAllMocks());

describe('search URL state', () => {
  it('round-trips filters and ignores invalid values', () => {
    const filters = filtersFromParams(
      new URLSearchParams(
        'q=jazz&city=Pune&free=false&minPrice=5000&type=online&sort=price_asc&page=2',
      ),
    );
    expect(filters).toEqual({
      q: 'jazz',
      city: 'Pune',
      free: false,
      minPrice: 5000,
      type: 'online',
      sort: 'price_asc',
      page: 2,
      limit: 12,
    });
    expect(paramsFromFilters(filters).toString()).toBe(
      'q=jazz&city=Pune&type=online&minPrice=5000&free=false&sort=price_asc&page=2',
    );
    expect(
      filtersFromParams(new URLSearchParams('type=space&sort=random&minPrice=-1&from=yesterday')),
    ).toEqual({ page: 1, limit: 12 });
  });

  it('computes date presets in the local calendar', () => {
    const wednesday = new Date(2026, 11, 9, 15); // Wed 9 Dec 2026
    expect(datePreset('today', wednesday)).toEqual({ from: '2026-12-09', to: '2026-12-09' });
    expect(datePreset('weekend', wednesday)).toEqual({ from: '2026-12-12', to: '2026-12-13' });
    expect(datePreset('week', wednesday)).toEqual({ from: '2026-12-09', to: '2026-12-15' });
  });
});

describe('search page', () => {
  it('loads results for the URL filters and shows removable chips', async () => {
    const search = vi.spyOn(marketplaceApi, 'search').mockResolvedValue(page([card()], 1));
    const { router } = renderRoutes(routes, '/events?q=jazz&category=music&free=true');

    expect(await screen.findByText('Midnight Jazz')).toBeInTheDocument();
    expect(search).toHaveBeenCalledWith(
      { q: 'jazz', category: 'music', free: true, page: 1, limit: 12 },
      expect.anything(),
    );
    expect(screen.getByText('1 event')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Remove filter Free' }));
    await waitFor(() => expect(router.state.location.search).toBe('?q=jazz&category=music'));
    await userEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('applies filters to the URL and resets to page 1', async () => {
    vi.spyOn(marketplaceApi, 'search').mockResolvedValue(page([card()], 30));
    const { router } = renderRoutes(routes, '/events?page=2');
    const filters = await screen.findByRole('complementary', { name: 'Filters' });
    await userEvent.click(within(filters).getByRole('button', { name: 'Online' }));
    await waitFor(() => expect(router.state.location.search).toBe('?type=online'));

    await userEvent.type(within(filters).getByLabelText('Max ₹'), '999.50');
    await userEvent.click(within(filters).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(router.state.location.search).toBe('?type=online&maxPrice=99950'));
  });

  it('shows a no-results state with a way out', async () => {
    vi.spyOn(marketplaceApi, 'search').mockResolvedValue(page([]));
    renderRoutes(routes, '/events?city=Atlantis');
    expect(await screen.findByText('No events match')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
  });
});

const detail = (overrides: Partial<PublicEventDetail> = {}): PublicEventDetail => ({
  ...card(),
  description: 'Three sets of live jazz.',
  tags: ['jazz'],
  subcategory: null,
  coverImage: null,
  gallery: [],
  location: {
    type: 'offline',
    venueId: null,
    venueName: 'Lamakaan',
    addressLine: 'Road No. 1',
    area: null,
    city: 'Hyderabad',
    cityKey: 'hyderabad',
    stateCode: 'TG',
    state: 'Telangana',
    countryCode: 'IN',
    postalCode: '500034',
    formattedAddress: 'Lamakaan, Road No. 1, Hyderabad, Telangana 500034, India',
    coordinates: null,
    onlinePlatform: null,
  },
  policies: {
    ageLimit: 18,
    refundPolicyText: 'No refunds within 48 hours.',
    additionalInfo: null,
    refundRules: { allowCancellation: false, requiresApproval: true, tiers: [] },
  },
  status: 'published',
  cancellationReason: null,
  ended: false,
  tickets: [
    {
      id: 't1',
      name: 'General admission',
      description: null,
      kind: 'general',
      price: 49_900,
      currency: 'INR',
      availableQuantity: 4,
      minPerOrder: 1,
      maxPerOrder: 10,
      salesStartAt: null,
      salesEndAt: null,
      saleState: 'on_sale',
    },
  ],
  organizer: {
    name: 'Midnight Sound',
    slug: 'midnight-sound',
    logoUrl: null,
    verified: true,
    description: 'Late-night music.',
  },
  ...overrides,
});

describe('event page', () => {
  it('shows details, tickets with availability, policies and organizer', async () => {
    vi.spyOn(marketplaceApi, 'detail').mockResolvedValue(detail());
    renderRoutes(routes, '/events/midnight-jazz');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Midnight Jazz' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Only 4 left')).toBeInTheDocument();
    expect(screen.getByText('Age 18+')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open in Maps/ })).toHaveAttribute(
      'href',
      expect.stringContaining('Lamakaan%2C%20Road%20No.%201'),
    );
    expect(screen.getByRole('link', { name: 'More from this organizer' })).toHaveAttribute(
      'href',
      '/organizers/midnight-sound',
    );
    // Nothing selected yet: reserving is disabled until a quantity is chosen.
    expect(screen.getByRole('button', { name: /Reserve tickets/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'More General admission' })).toBeEnabled();
  });

  it('explains cancelled events and disables sales', async () => {
    vi.spyOn(marketplaceApi, 'detail').mockResolvedValue(
      detail({ status: 'cancelled', cancellationReason: 'Artist unwell', available: false }),
    );
    renderRoutes(routes, '/events/midnight-jazz');
    expect(await screen.findByText('This event has been cancelled')).toBeInTheDocument();
    expect(screen.getByText('Artist unwell')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Not on sale/ })).toBeDisabled();
  });

  it('builds map links from coordinates when available, never for online events', () => {
    const base = detail().location;
    expect(mapUrl({ ...base, coordinates: { latitude: 17.4, longitude: 78.4 } })).toBe(
      'https://www.google.com/maps/search/?api=1&query=17.4%2C78.4',
    );
    expect(mapUrl({ ...base, type: 'online' })).toBeNull();
  });
});

describe('organizer profile', () => {
  it('shows public information and upcoming events', async () => {
    const profile: OrganizerProfile = {
      organization: {
        name: 'Midnight Sound',
        slug: 'midnight-sound',
        description: 'Late-night electronic events',
        logoUrl: null,
        coverImageUrl: null,
        website: 'https://midnight.example',
        socialLinks: {
          instagram: 'https://instagram.com/midnight',
          x: null,
          facebook: null,
          linkedin: null,
          youtube: null,
        },
        city: 'Hyderabad',
        countryCode: 'IN',
        verified: true,
      },
      upcomingEvents: [card()],
      upcomingCount: 1,
    };
    vi.spyOn(marketplaceApi, 'organizer').mockResolvedValue(profile);
    renderRoutes(routes, '/organizers/midnight-sound');
    expect(
      await screen.findByRole('heading', { level: 1, name: /Midnight Sound/ }),
    ).toBeInTheDocument();
    expect(screen.getAllByLabelText('Verified organizer').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: /Instagram/ })).toHaveAttribute(
      'href',
      'https://instagram.com/midnight',
    );
    expect(screen.getByText('Midnight Jazz')).toBeInTheDocument();
  });
});

describe('SEO metadata', () => {
  const head = (selector: string) => document.head.querySelector(selector);

  it('event pages publish title, description, canonical URL and Schema.org Event data', async () => {
    vi.spyOn(marketplaceApi, 'detail').mockResolvedValue(detail());
    vi.spyOn(engagementApi, 'reviews').mockResolvedValue({
      items: [],
      summary: { count: 0, average: null, distribution: [0, 0, 0, 0, 0] },
      pagination: { page: 1, limit: 10, totalItems: 0, totalPages: 1 },
    } as unknown as Awaited<ReturnType<typeof engagementApi.reviews>>);
    renderRoutes(routes, '/events/midnight-jazz?utm_source=x');
    await screen.findByRole('heading', { level: 1, name: 'Midnight Jazz' });

    await waitFor(() => expect(document.title).toBe('Midnight Jazz · Eventra'));
    expect(head('meta[name="description"]')).toHaveAttribute('content', 'Live jazz');
    // Canonical drops the query string.
    expect(head('link[rel="canonical"]')?.getAttribute('href')).toMatch(/\/events\/midnight-jazz$/);
    expect(head('meta[name="robots"]')).toBeNull();
    const ld = JSON.parse(head('script[type="application/ld+json"]')?.textContent ?? '{}') as {
      '@type': string;
      name: string;
      eventStatus: string;
      location: { address: { addressLocality: string } };
      offers: { price: string; priceCurrency: string; availability: string }[];
    };
    expect(ld['@type']).toBe('Event');
    expect(ld.name).toBe('Midnight Jazz');
    expect(ld.eventStatus).toBe('https://schema.org/EventScheduled');
    expect(ld.location.address.addressLocality).toBe('Hyderabad');
    // Paise are converted to rupees for Schema.org.
    expect(ld.offers[0]).toMatchObject({
      price: '499.00',
      priceCurrency: 'INR',
      availability: 'https://schema.org/InStock',
    });
  });

  it('private and token pages are marked noindex', async () => {
    renderRoutes(routes, '/login');
    await waitFor(() =>
      expect(head('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow'),
    );
    expect(head('link[rel="canonical"]')).toBeNull();
  });
});
