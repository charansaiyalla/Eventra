import {
  ALL_PERMISSIONS,
  type FinanceSummary,
  type StudioBookingRow,
  type StudioDashboard,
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

import { studioApi } from './api';

const days = (n: number, value = 0) =>
  Array.from({ length: n }, (_, i) => ({
    date: `2026-11-${String(i + 1).padStart(2, '0')}`,
    value: i === n - 1 ? value : 0,
  }));

const row: StudioBookingRow = {
  id: 'b1',
  reference: 'EVT-ABCD2345',
  status: 'confirmed',
  paymentStatus: 'paid',
  event: { id: 'e1', title: 'Midnight Jazz' },
  customer: { name: 'Asha Rao', email: 'asha@example.com' },
  quantity: 2,
  total: 99_800,
  refundedAmount: 0,
  currency: 'INR',
  needsReview: false,
  createdAt: '2026-11-30T10:00:00.000Z',
};

const dashboard = (overrides: Partial<StudioDashboard> = {}): StudioDashboard => ({
  events: {
    counts: { draft: 1, published: 2, cancelled: 0, archived: 0 },
    upcoming: [
      {
        id: 'e1',
        title: 'Midnight Jazz',
        status: 'published',
        startsAt: '2026-12-24T14:30:00.000Z',
        timezone: 'Asia/Kolkata',
        capacity: 100,
        sold: 40,
        checkedIn: 0,
      },
    ],
  },
  sales: {
    bookingsLast30Days: 12,
    ticketsSoldLast30Days: 30,
    ticketsSoldAllTime: 40,
    pendingRefundRequests: 1,
    recentBookings: [row],
  },
  revenue: {
    currency: 'INR',
    capturedLast30Days: 500_000,
    refundedLast30Days: 50_000,
    netLast30Days: 450_000,
    dailyCaptured: days(30, 500_000),
  },
  ...overrides,
});

beforeEach(() => {
  useAuthStore.getState().setSession(testSession());
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
  vi.spyOn(orgApi, 'mine').mockResolvedValue([]);
});
afterEach(() => vi.restoreAllMocks());

describe('studio dashboard', () => {
  it('shows real metrics and the revenue chart', async () => {
    vi.spyOn(orgApi, 'get').mockResolvedValue(testOrganization(ALL_PERMISSIONS));
    vi.spyOn(studioApi, 'dashboard').mockResolvedValue(dashboard());
    renderRoutes(routes, '/organizer/o1/dashboard');

    expect(await screen.findByText('₹4,500')).toBeInTheDocument();
    expect(screen.getByText('40 / 100 sold · 0 checked in')).toBeInTheDocument();
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Captured per day (last 30 days)' }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show as table' }));
    expect(screen.getAllByRole('row')).toHaveLength(31);
  });

  it('shows navigation by permission, not role', async () => {
    vi.spyOn(orgApi, 'get').mockResolvedValue(
      testOrganization(['organization.read', 'event.read', 'checkin.read', 'checkin.scan']),
    );
    vi.spyOn(studioApi, 'dashboard').mockResolvedValue(dashboard({ sales: null, revenue: null }));
    renderRoutes(routes, '/organizer/o1/dashboard');

    const nav = await screen.findByRole('navigation', { name: /Organizer|Main|Primary/i });
    await waitFor(() => expect(within(nav).getByRole('link', { name: 'Check-in' })).toBeVisible());
    expect(within(nav).queryByRole('link', { name: 'Finance' })).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Bookings' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Net \(30 days\)/)).not.toBeInTheDocument();
  });
});

describe('finance', () => {
  const summary: FinanceSummary = {
    currency: 'INR',
    range: { from: '2026-11-01T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' },
    grossSales: 160_000,
    discounts: 10_300,
    tax: 0,
    captured: 149_700,
    refunded: 30_000,
    pendingRefunds: 0,
    net: 119_700,
    platformFee: null,
    platformFeeBps: null,
    providerFee: null,
    netAfterFees: null,
    exceptions: { count: 0, amount: 0 },
    byEvent: [
      {
        eventId: 'e1',
        title: 'Midnight Jazz',
        ticketsSold: 4,
        captured: 149_700,
        refunded: 30_000,
        net: 119_700,
      },
    ],
    byMethod: [],
    dailyCaptured: days(30, 149_700),
    dailyRefunded: days(30, 30_000),
  };

  it('separates gross, captured, refunds and net, and exports CSV', async () => {
    vi.spyOn(orgApi, 'get').mockResolvedValue(testOrganization(ALL_PERMISSIONS));
    vi.spyOn(studioApi, 'finance').mockResolvedValue(summary);
    vi.spyOn(studioApi, 'ledger').mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 25, totalItems: 0, totalPages: 0 },
    });
    const exportLedger = vi.spyOn(studioApi, 'exportLedger').mockResolvedValue();
    renderRoutes(routes, '/organizer/o1/finance');

    expect(await screen.findByText('₹1,600')).toBeInTheDocument(); // gross
    expect(screen.getAllByText('₹1,497').length).toBeGreaterThan(0); // captured
    expect(screen.getAllByText('₹1,197').length).toBeGreaterThan(0); // net
    expect(screen.getByText('Not configured')).toBeInTheDocument();
    expect(screen.getByText('No transactions in this period')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Export CSV/ }));
    await waitFor(() =>
      expect(exportLedger).toHaveBeenCalledWith('o1', { from: '', to: '', eventId: '' }),
    );
  });

  it('is denied without finance.read', async () => {
    vi.spyOn(orgApi, 'get').mockResolvedValue(testOrganization(['organization.read']));
    const finance = vi.spyOn(studioApi, 'finance');
    renderRoutes(routes, '/organizer/o1/finance');
    expect(await screen.findByText('Access denied')).toBeInTheDocument();
    expect(finance).not.toHaveBeenCalled();
  });
});

describe('bookings', () => {
  it('lists and filters organization bookings', async () => {
    vi.spyOn(orgApi, 'get').mockResolvedValue(testOrganization(ALL_PERMISSIONS));
    const list = vi.spyOn(studioApi, 'bookings').mockResolvedValue({
      items: [row],
      pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 },
    });
    renderRoutes(routes, '/organizer/o1/bookings');
    expect(await screen.findByText('EVT-ABCD2345')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Search'), 'asha');
    await userEvent.click(screen.getByRole('button', { name: 'Search bookings' }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        'o1',
        expect.objectContaining({ q: 'asha' }),
        expect.anything(),
      ),
    );
  });
});
