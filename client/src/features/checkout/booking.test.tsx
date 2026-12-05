import {
  ALL_PERMISSIONS,
  type Booking,
  type CheckoutQuote,
  type ReservationGroup,
} from '@eventra/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { orgApi } from '@/features/organizations/api';
import { apiClient } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { testOrganization, testSession } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { bookingsApi, reservationsApi } from './api';

const now = Date.now();
const hold: ReservationGroup = {
  groupId: 'g1',
  status: 'active',
  expiresAt: new Date(now + 10 * 60_000).toISOString(),
  serverTime: new Date(now).toISOString(),
  currency: 'INR',
  totalAmount: 99_800,
  items: [
    {
      reservationId: 'r1',
      reference: 'RSV-1',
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
};

const quote = (overrides: Partial<CheckoutQuote> = {}): CheckoutQuote => ({
  groupId: 'g1',
  expiresAt: hold.expiresAt,
  subtotal: 99_800,
  discount: 0,
  tax: 0,
  total: 99_800,
  currency: 'INR',
  coupon: null,
  couponError: null,
  ...overrides,
});

const booking = (overrides: Partial<Booking> = {}): Booking => ({
  id: 'b1',
  reference: 'EVT-ABCD2345',
  status: 'pending_payment',
  paymentStatus: 'unpaid',
  event: {
    id: 'e1',
    slug: 'midnight-jazz',
    title: 'Midnight Jazz',
    startsAt: '2026-12-24T14:30:00.000Z',
    timezone: 'Asia/Kolkata',
    venueName: 'Lamakaan',
    city: 'Hyderabad',
  },
  items: [
    {
      ticketTypeId: 't1',
      ticketName: 'General admission',
      ticketDescription: null,
      quantity: 2,
      unitPrice: 49_900,
      subtotal: 99_800,
    },
  ],
  quantity: 2,
  pricing: {
    subtotal: 99_800,
    discount: 10_000,
    tax: 0,
    total: 89_800,
    currency: 'INR',
    coupon: { code: 'JAZZ', discountType: 'fixed', discountValue: 10_000 },
  },
  reservationGroupId: 'g1',
  expiresAt: hold.expiresAt,
  createdAt: '2026-12-06T10:00:00.000Z',
  confirmedAt: null,
  cancelledAt: null,
  refundedAmount: 0,
  ...overrides,
});

beforeEach(() => {
  useAuthStore.getState().setSession(testSession());
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
});
afterEach(() => vi.restoreAllMocks());

describe('checkout', () => {
  it('applies a coupon through the server quote and creates the booking', async () => {
    vi.spyOn(reservationsApi, 'get').mockResolvedValue(hold);
    const quoteSpy = vi.spyOn(bookingsApi, 'quote').mockImplementation((_g, code) =>
      Promise.resolve(
        code
          ? quote({
              discount: 10_000,
              total: 89_800,
              coupon: { code: 'JAZZ', discountType: 'fixed', discountValue: 10_000 },
            })
          : quote(),
      ),
    );
    const create = vi.spyOn(bookingsApi, 'create').mockResolvedValue(booking());
    vi.spyOn(bookingsApi, 'get').mockResolvedValue(booking());
    const { router } = renderRoutes(routes, '/checkout/g1');

    expect(await screen.findByText('Total payable')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Discount code'), 'jazz');
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText('JAZZ applied')).toBeInTheDocument();
    expect(quoteSpy).toHaveBeenLastCalledWith('g1', 'JAZZ');
    expect(screen.getByText('−₹100')).toBeInTheDocument();

    const pay = screen.getByRole('button', { name: /Continue to payment · ₹898/ });
    expect(pay).toBeDisabled(); // terms not accepted
    await userEvent.click(screen.getByRole('checkbox', { name: 'I accept the terms' }));
    await userEvent.click(pay);
    await waitFor(() => expect(router.state.location.pathname).toBe('/account/bookings/b1'));
    const [input, key] = create.mock.calls[0]!;
    expect(input).toEqual({ groupId: 'g1', couponCode: 'JAZZ' });
    expect(key).toMatch(/^[a-f0-9]{32}$/);
  });

  it('shows coupon errors without blocking checkout', async () => {
    vi.spyOn(reservationsApi, 'get').mockResolvedValue(hold);
    vi.spyOn(bookingsApi, 'quote').mockImplementation((_g, code) =>
      Promise.resolve(
        code
          ? quote({ couponError: { code: 'COUPON_EXPIRED', message: 'This code has expired' } })
          : quote(),
      ),
    );
    renderRoutes(routes, '/checkout/g1');
    await userEvent.type(await screen.findByLabelText('Discount code'), 'OLD');
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText('This code has expired')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Continue to payment · ₹998/ })).toBeInTheDocument();
  });
});

describe('booking pages', () => {
  it('shows the snapshot breakdown and lets an unpaid booking be cancelled', async () => {
    vi.spyOn(bookingsApi, 'get').mockResolvedValue(booking());
    const cancel = vi
      .spyOn(bookingsApi, 'cancel')
      .mockResolvedValue(booking({ status: 'cancelled' }));
    renderRoutes(routes, '/account/bookings/b1');
    expect(await screen.findByText('Booking EVT-ABCD2345')).toBeInTheDocument();
    expect(screen.getByText('Awaiting payment')).toBeInTheDocument();
    expect(screen.getByText('Discount (JAZZ)')).toBeInTheDocument();
    expect(screen.getByText('₹898')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel booking' }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith('b1'));
  });

  it('lists real bookings', async () => {
    vi.spyOn(bookingsApi, 'list').mockResolvedValue({
      items: [booking({ status: 'confirmed', paymentStatus: 'paid' })],
      pagination: { page: 1, limit: 10, totalItems: 1, totalPages: 1 },
    });
    renderRoutes(routes, '/account/bookings');
    const link = await screen.findByRole('link', { name: /Midnight Jazz/ });
    expect(link).toHaveAttribute('href', '/account/bookings/b1');
    expect(within(link).getByText('Confirmed')).toBeInTheDocument();
  });
});

describe('organizer coupons', () => {
  it('creates a percentage coupon stored in basis points', async () => {
    vi.spyOn(orgApi, 'mine').mockResolvedValue([]);
    vi.spyOn(orgApi, 'get').mockResolvedValue(testOrganization(ALL_PERMISSIONS));
    const request = vi.spyOn(apiClient, 'request');
    renderRoutes(routes, '/organizer/o1/coupons');
    await userEvent.click(await screen.findByRole('button', { name: 'New coupon' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/^Code/), 'jazz12');
    await userEvent.type(within(dialog).getByLabelText(/Percent/), '12.5');
    await userEvent.type(within(dialog).getByLabelText(/Maximum discount/), '200');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create coupon' }));
    await waitFor(() => {
      const call = request.mock.calls
        .map(([config]) => config)
        .find((config) => config.method === 'POST' && config.url === '/organizations/o1/coupons');
      expect(call?.data).toMatchObject({
        code: 'JAZZ12',
        discountType: 'percentage',
        discountValue: 1_250,
        maxDiscountAmount: 20_000,
      });
    });
  });
});
