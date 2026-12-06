import type { PublicEventDetail, ReservationGroup } from '@eventra/shared';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { marketplaceApi } from '@/features/marketplace/api';
import { apiClient } from '@/lib/api/api-client';
import { ApiError } from '@/lib/api/api-error';
import { useAuthStore } from '@/stores/auth-store';
import { testSession } from '@/test/fixtures';
import { engagementApi } from '@/features/engagement/api';
import { renderRoutes } from '@/test/render';

import { reservationsApi } from './api';

const detail = (overrides: Partial<PublicEventDetail> = {}): PublicEventDetail => ({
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
  venueName: 'Lamakaan',
  priceFrom: 49_900,
  priceTo: 49_900,
  currency: 'INR',
  available: true,
  isFeatured: false,
  description: null,
  tags: [],
  subcategory: null,
  coverImage: null,
  gallery: [],
  location: {
    type: 'offline',
    venueId: null,
    venueName: 'Lamakaan',
    addressLine: null,
    area: null,
    city: 'Hyderabad',
    cityKey: 'hyderabad',
    stateCode: 'TG',
    state: 'Telangana',
    countryCode: 'IN',
    postalCode: null,
    formattedAddress: 'Lamakaan, Hyderabad',
    coordinates: null,
    onlinePlatform: null,
  },
  policies: {
    ageLimit: null,
    refundPolicyText: null,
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
      availableQuantity: 3,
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
    verified: false,
    description: null,
  },
  ...overrides,
});

function hold(overrides: Partial<ReservationGroup> = {}): ReservationGroup {
  const now = Date.now();
  return {
    groupId: 'g1',
    status: 'active',
    expiresAt: new Date(now + 10 * 60_000).toISOString(),
    serverTime: new Date(now).toISOString(),
    currency: 'INR',
    totalAmount: 99_800,
    items: [
      {
        reservationId: 'r1',
        reference: 'RSV-ABCDEF1234',
        ticketTypeId: 't1',
        ticketName: 'General admission',
        quantity: 2,
        unitPrice: 49_900,
        totalAmount: 99_800,
        status: 'active',
      },
    ],
    event: {
      id: 'e1',
      slug: 'midnight-jazz',
      title: 'Midnight Jazz',
      startsAt: '2026-12-24T14:30:00.000Z',
      timezone: 'Asia/Kolkata',
      venueName: 'Lamakaan',
      city: 'Hyderabad',
      coverImageUrl: null,
    },
    bookingId: null,
    ...overrides,
  };
}

beforeEach(() => {
  useAuthStore.getState().setSession(testSession());
  vi.spyOn(engagementApi, 'reviews').mockResolvedValue({
    items: [],
    summary: { average: null, count: 0, distribution: [0, 0, 0, 0, 0] },
    pagination: { page: 1, limit: 10, totalItems: 0, totalPages: 0 },
  });
  vi.spyOn(engagementApi, 'trackView').mockResolvedValue({ counted: true });
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
  vi.spyOn(marketplaceApi, 'detail').mockResolvedValue(detail());
});
afterEach(() => vi.restoreAllMocks());

describe('ticket selection', () => {
  it('reserves the chosen quantities with an idempotency key and opens checkout', async () => {
    const create = vi.spyOn(reservationsApi, 'create').mockResolvedValue(hold());
    vi.spyOn(reservationsApi, 'get').mockResolvedValue(hold());
    const { router } = renderRoutes(routes, '/events/midnight-jazz');

    const more = await screen.findByRole('button', { name: 'More General admission' });
    await userEvent.click(more);
    await userEvent.click(more);
    await userEvent.click(more);
    expect(more).toBeDisabled(); // only 3 left
    expect(screen.getByText('₹1,497')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Fewer General admission' }));
    await userEvent.click(screen.getByRole('button', { name: /Reserve tickets/ }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/checkout/g1'));
    const [input, key] = create.mock.calls[0]!;
    expect(input).toEqual({ items: [{ ticketTypeId: 't1', quantity: 2 }] });
    expect(key).toMatch(/^[a-f0-9]{32}$/);
  });

  it('explains conflicts and offers to resume an existing hold', async () => {
    vi.spyOn(reservationsApi, 'create').mockRejectedValue(
      new ApiError({
        status: 409,
        code: 'ACTIVE_RESERVATION_EXISTS',
        message: 'You already have tickets on hold for this event',
        details: { groupId: 'g9' },
      }),
    );
    renderRoutes(routes, '/events/midnight-jazz');
    await userEvent.click(await screen.findByRole('button', { name: 'More General admission' }));
    await userEvent.click(screen.getByRole('button', { name: /Reserve tickets/ }));
    expect(await screen.findByText(/already have tickets on hold/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Resume that checkout' })).toHaveAttribute(
      'href',
      '/checkout/g9',
    );
  });

  it('sends signed-out visitors to sign in before reserving', async () => {
    useAuthStore.getState().clear();
    const create = vi.spyOn(reservationsApi, 'create');
    const { router } = renderRoutes(routes, '/events/midnight-jazz');
    await userEvent.click(await screen.findByRole('button', { name: 'More General admission' }));
    await userEvent.click(screen.getByRole('button', { name: /Reserve tickets/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(create).not.toHaveBeenCalled();
  });
});

describe('checkout hold page', () => {
  it('shows the held items, total and a server-based countdown', async () => {
    vi.spyOn(reservationsApi, 'get').mockResolvedValue(hold());
    renderRoutes(routes, '/checkout/g1');
    expect(await screen.findByText('2 × General admission')).toBeInTheDocument();
    expect(screen.getAllByText('₹998').length).toBeGreaterThan(0);
    expect(screen.getByRole('timer')).toHaveTextContent(/^(10:00|09:5\d)$/);
  });

  it('asks the server when the countdown ends and shows the expired state', async () => {
    const now = Date.now();
    const get = vi
      .spyOn(reservationsApi, 'get')
      .mockResolvedValueOnce(
        hold({
          expiresAt: new Date(now + 1_000).toISOString(),
          serverTime: new Date(now).toISOString(),
        }),
      )
      .mockResolvedValue(hold({ status: 'expired' }));
    renderRoutes(routes, '/checkout/g1');
    expect(
      await screen.findByText('Your hold expired', {}, { timeout: 5_000 }),
    ).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('link', { name: 'Select tickets again' })).toHaveAttribute(
      'href',
      '/events/midnight-jazz',
    );
  });

  it('releases tickets on request', async () => {
    vi.spyOn(reservationsApi, 'get').mockResolvedValue(hold());
    const cancel = vi
      .spyOn(reservationsApi, 'cancel')
      .mockResolvedValue(hold({ status: 'cancelled' }));
    renderRoutes(routes, '/checkout/g1');
    await userEvent.click(await screen.findByRole('button', { name: 'Release tickets' }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith('g1'));
    expect(await screen.findByText('This reservation was cancelled')).toBeInTheDocument();
  });

  it('requires sign-in', async () => {
    useAuthStore.getState().clear();
    const { router } = renderRoutes(routes, '/checkout/g1');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
  });
});
