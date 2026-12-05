import type { Booking } from '@eventra/shared';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { bookingsApi } from '@/features/checkout/api';
import { apiClient } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { testSession } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { paymentsApi } from './api';
import * as checkout from './razorpay-checkout';

vi.mock('./razorpay-checkout', () => ({ openRazorpayCheckout: vi.fn(), loadRazorpay: vi.fn() }));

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
    venueName: null,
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
  pricing: { subtotal: 99_800, discount: 0, tax: 0, total: 99_800, currency: 'INR', coupon: null },
  reservationGroupId: 'g1',
  expiresAt: new Date(Date.now() + 8 * 60_000).toISOString(),
  createdAt: '2026-12-06T10:00:00.000Z',
  confirmedAt: null,
  cancelledAt: null,
  refundedAmount: 0,
  ...overrides,
});

const order = {
  keyId: 'rzp_test_x',
  orderId: 'order_abc123',
  amount: 99_800,
  currency: 'INR',
  bookingId: 'b1',
  reference: 'EVT-ABCD2345',
  name: 'Eventra',
  description: 'Midnight Jazz',
  prefill: { name: 'Asha', email: 'asha@example.com' },
};

beforeEach(() => {
  useAuthStore.getState().setSession(testSession());
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
  vi.spyOn(paymentsApi, 'config').mockResolvedValue({ enabled: true });
});
afterEach(() => vi.restoreAllMocks());

describe('payment panel', () => {
  it('opens Razorpay with the server order and sends the callback to the server', async () => {
    const get = vi
      .spyOn(bookingsApi, 'get')
      .mockResolvedValueOnce(booking())
      .mockResolvedValue(booking({ status: 'confirmed', paymentStatus: 'paid' }));
    vi.spyOn(paymentsApi, 'createOrder').mockResolvedValue(order);
    const verify = vi.spyOn(paymentsApi, 'verify').mockResolvedValue({
      bookingId: 'b1',
      bookingStatus: 'confirmed',
      paymentStatus: 'paid',
      outcome: 'confirmed',
    });
    vi.mocked(checkout.openRazorpayCheckout).mockImplementation((_order, callbacks) => {
      callbacks.onSuccess({
        razorpay_order_id: 'order_abc123',
        razorpay_payment_id: 'pay_xyz789',
        razorpay_signature: 'f'.repeat(64),
      });
      return Promise.resolve();
    });

    renderRoutes(routes, '/account/bookings/b1');
    await userEvent.click(await screen.findByRole('button', { name: /Pay ₹998/ }));
    await waitFor(() =>
      expect(verify).toHaveBeenCalledWith({
        razorpay_order_id: 'order_abc123',
        razorpay_payment_id: 'pay_xyz789',
        razorpay_signature: 'f'.repeat(64),
      }),
    );
    expect(checkout.openRazorpayCheckout).toHaveBeenCalledWith(order, expect.anything());
    expect(await screen.findByText("You're going!")).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('shows failures and offers a retry', async () => {
    vi.spyOn(bookingsApi, 'get').mockResolvedValue(booking());
    vi.spyOn(paymentsApi, 'createOrder').mockResolvedValue(order);
    vi.mocked(checkout.openRazorpayCheckout).mockImplementation((_order, callbacks) => {
      callbacks.onFailure('Card declined by bank');
      return Promise.resolve();
    });
    renderRoutes(routes, '/account/bookings/b1');
    await userEvent.click(await screen.findByRole('button', { name: /Pay ₹998/ }));
    expect(await screen.findByText('Card declined by bank')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Try again ₹998/ })).toBeEnabled();
  });

  it('keeps checking while the server verifies the payment', async () => {
    vi.spyOn(bookingsApi, 'get').mockResolvedValue(booking({ paymentStatus: 'pending' }));
    renderRoutes(routes, '/account/bookings/b1');
    expect(await screen.findByText('Checking your payment')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pay ₹998/ })).toBeDisabled();
  });

  it('explains when online payments are not configured', async () => {
    vi.spyOn(paymentsApi, 'config').mockResolvedValue({ enabled: false });
    vi.spyOn(bookingsApi, 'get').mockResolvedValue(booking());
    renderRoutes(routes, '/account/bookings/b1');
    expect(await screen.findByText("Online payments aren't available")).toBeInTheDocument();
  });
});
