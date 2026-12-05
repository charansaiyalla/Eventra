import { ALL_PERMISSIONS, type Booking, type Refund } from '@eventra/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { bookingsApi } from '@/features/checkout/api';
import { inputFromValues, valuesFromEvent } from '@/features/events/event-form';
import { refundPolicySummary } from '@/features/marketplace/labels';
import { orgApi } from '@/features/organizations/api';
import { paymentsApi } from '@/features/payments/api';
import { apiClient } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { testEvent, testOrganization, testSession } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { refundsApi } from './api';

const booking = (overrides: Partial<Booking> = {}): Booking => ({
  id: 'b1',
  reference: 'EVT-ABCD2345',
  status: 'confirmed',
  paymentStatus: 'paid',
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
  expiresAt: '2026-12-06T10:10:00.000Z',
  createdAt: '2026-12-06T10:00:00.000Z',
  confirmedAt: '2026-12-06T10:05:00.000Z',
  cancelledAt: null,
  refundedAmount: 0,
  ...overrides,
});

const refund = (overrides: Partial<Refund> = {}): Refund => ({
  id: 'r1',
  bookingId: 'b1',
  bookingReference: 'EVT-ABCD2345',
  amount: 99_800,
  currency: 'INR',
  reason: 'customer_request',
  customerNote: 'Cannot make it',
  status: 'requested',
  rejectionReason: null,
  failure: null,
  createdAt: '2026-12-06T11:00:00.000Z',
  approvedAt: null,
  processedAt: null,
  customer: { name: 'Alice', email: 'alice@example.com' },
  eventTitle: 'Midnight Jazz',
  ...overrides,
});

beforeEach(() => {
  useAuthStore.getState().setSession(testSession());
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
  vi.spyOn(paymentsApi, 'config').mockResolvedValue({ enabled: true });
});
afterEach(() => vi.restoreAllMocks());

describe('customer refund panel', () => {
  it('shows the policy-based amount and requests a refund', async () => {
    vi.spyOn(bookingsApi, 'get').mockResolvedValue(booking());
    vi.spyOn(refundsApi, 'forBooking').mockResolvedValue([]);
    vi.spyOn(refundsApi, 'eligibility').mockResolvedValue({
      eligible: true,
      reason: null,
      amount: 49_900,
      refundBps: 5_000,
      requiresApproval: true,
      cancelOnly: false,
      refundedSoFar: 0,
    });
    const request = vi.spyOn(refundsApi, 'request').mockResolvedValue({ refund: refund() });
    renderRoutes(routes, '/account/bookings/b1');

    expect(await screen.findByText(/get ₹499 back \(50%/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Request a refund' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Travel plans changed');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Request refund' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('b1', 'Travel plans changed'));
  });

  it('explains when cancellation is not possible and lists refund history', async () => {
    vi.spyOn(bookingsApi, 'get').mockResolvedValue(booking({ status: 'partially_refunded' }));
    vi.spyOn(refundsApi, 'forBooking').mockResolvedValue([
      refund({ status: 'processing', amount: 20_000 }),
    ]);
    vi.spyOn(refundsApi, 'eligibility').mockResolvedValue({
      eligible: false,
      reason: 'The cancellation window for this event has closed.',
      amount: 0,
      refundBps: 0,
      requiresApproval: true,
      cancelOnly: false,
      refundedSoFar: 20_000,
    });
    renderRoutes(routes, '/account/bookings/b1');
    expect(
      await screen.findByText('The cancellation window for this event has closed.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Processing')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Request a refund' })).not.toBeInTheDocument();
  });
});

describe('organizer refunds', () => {
  beforeEach(() => {
    vi.spyOn(orgApi, 'mine').mockResolvedValue([]);
    vi.spyOn(orgApi, 'get').mockResolvedValue(testOrganization(ALL_PERMISSIONS));
  });

  it('approves and declines requests', async () => {
    vi.spyOn(refundsApi, 'listForOrganization').mockResolvedValue({
      items: [refund()],
      pagination: { page: 1, limit: 20, totalItems: 1, totalPages: 1 },
    });
    const approve = vi
      .spyOn(refundsApi, 'approve')
      .mockResolvedValue(refund({ status: 'processing' }));
    const reject = vi.spyOn(refundsApi, 'reject').mockResolvedValue(refund({ status: 'rejected' }));
    renderRoutes(routes, '/organizer/o1/refunds');

    await userEvent.click(await screen.findByRole('button', { name: /Approve/ }));
    await waitFor(() => expect(approve).toHaveBeenCalledWith('o1', 'r1'));

    await userEvent.click(screen.getByRole('button', { name: 'Decline refund for EVT-ABCD2345' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Decline refund' });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Outside the policy window');
    await userEvent.click(confirm);
    await waitFor(() =>
      expect(reject).toHaveBeenCalledWith('o1', 'r1', 'Outside the policy window'),
    );
  });

  it('hides approval controls without refund.manage', async () => {
    vi.mocked(orgApi.get).mockResolvedValue(
      testOrganization(['organization.read', 'finance.read']),
    );
    vi.spyOn(refundsApi, 'listForOrganization').mockResolvedValue({
      items: [refund()],
      pagination: { page: 1, limit: 20, totalItems: 1, totalPages: 1 },
    });
    renderRoutes(routes, '/organizer/o1/refunds');
    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument();
  });
});

describe('refund rules', () => {
  it('round-trips the policy through the event form as basis points', () => {
    const event = testEvent({
      policies: {
        ageLimit: null,
        refundPolicyText: null,
        additionalInfo: null,
        refundRules: {
          allowCancellation: true,
          requiresApproval: false,
          tiers: [
            { hoursBeforeStart: 168, refundBps: 10_000 },
            { hoursBeforeStart: 24, refundBps: 2_550 },
          ],
        },
      },
    });
    const values = valuesFromEvent(event);
    expect(values.refundTiers).toEqual([
      { hours: '168', percent: '100' },
      { hours: '24', percent: '25.5' },
    ]);
    expect(inputFromValues(values).policies?.refundRules).toEqual({
      allowCancellation: true,
      requiresApproval: false,
      tiers: [
        { hoursBeforeStart: 168, refundBps: 10_000 },
        { hoursBeforeStart: 24, refundBps: 2_550 },
      ],
    });
  });

  it('summarizes the policy for buyers', () => {
    expect(
      refundPolicySummary({
        allowCancellation: true,
        requiresApproval: true,
        tiers: [
          { hoursBeforeStart: 168, refundBps: 10_000 },
          { hoursBeforeStart: 24, refundBps: 5_000 },
        ],
      }),
    ).toBe(
      'Full refund if you cancel at least 7 days before · 50% refund if you cancel at least 24 hours before. Requests are reviewed by the organizer.',
    );
    expect(
      refundPolicySummary({ allowCancellation: false, requiresApproval: true, tiers: [] }),
    ).toContain("aren't offered");
  });
});
