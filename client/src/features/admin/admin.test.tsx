import type { AdminDashboard, AdminUserDetail, PlatformSettings } from '@eventra/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { apiClient } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { testSession } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { adminApi } from './api';

const days = [{ date: '2026-12-06', value: 0 }];
const dashboard: AdminDashboard = {
  users: { total: 120, newLast30Days: 14, suspended: 2 },
  organizations: { total: 9, pendingVerification: 3, suspended: 1 },
  events: { published: 21, draft: 4, cancelled: 1 },
  commerce: {
    bookingsLast30Days: 40,
    ticketsSoldLast30Days: 75,
    capturedLast30Days: 1_250_000,
    refundedLast30Days: 50_000,
  },
  dailyCaptured: days,
  dailySignups: days,
  queues: {
    pendingVerifications: 3,
    pendingEventReviews: 0,
    openEventReports: 2,
    pendingReviewModeration: 1,
    paymentExceptions: 0,
    failedOutboxMessages: 0,
  },
};

const user: AdminUserDetail = {
  id: 'u2',
  name: 'Asha Rao',
  email: 'asha@example.com',
  status: 'active',
  platformRole: 'user',
  emailVerified: true,
  createdAt: '2026-10-01T00:00:00.000Z',
  suspendedAt: null,
  suspensionReason: null,
  activeSessions: 2,
  memberships: [],
  bookings: { total: 3, confirmed: 2 },
  recentActivity: [],
};

beforeEach(() => {
  useAuthStore.getState().setSession(testSession('access-1', { platformRole: 'super_admin' }));
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
});
afterEach(() => vi.restoreAllMocks());

describe('super admin', () => {
  it('shows platform metrics and work queues', async () => {
    vi.spyOn(adminApi, 'dashboard').mockResolvedValue(dashboard);
    renderRoutes(routes, '/admin');
    expect(await screen.findByText('Platform controls · actions are audited')).toBeInTheDocument();
    expect(await screen.findByText('₹12,500')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Verifications 3/ })).toHaveAttribute(
      'href',
      '/admin/organizations?verification=pending',
    );
  });

  it('suspends a user only with a reason', async () => {
    vi.spyOn(adminApi, 'users').mockResolvedValue({
      items: [user],
      pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 },
    });
    vi.spyOn(adminApi, 'user').mockResolvedValue(user);
    const suspend = vi
      .spyOn(adminApi, 'suspendUser')
      .mockResolvedValue({ ...user, status: 'suspended' });
    renderRoutes(routes, '/admin/users');
    await userEvent.click(await screen.findByRole('button', { name: 'Asha Rao' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Suspend' }));
    const confirm = await screen.findByRole('button', { name: 'Confirm' });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox', { name: /Reason/ }), 'Chargeback fraud');
    await userEvent.click(confirm);
    await waitFor(() => expect(suspend).toHaveBeenCalledWith('u2', 'Chargeback fraud'));
  });

  it('saves platform settings', async () => {
    const settings: PlatformSettings = {
      maintenanceMode: false,
      maintenanceMessage: null,
      registrationOpen: true,
      eventModeration: 'none',
      reviewModeration: 'pre',
      features: { reviews: true, campaigns: true, analyticsTracking: true },
      updatedAt: null,
    };
    vi.spyOn(adminApi, 'settings').mockResolvedValue(settings);
    const update = vi
      .spyOn(adminApi, 'updateSettings')
      .mockResolvedValue({ ...settings, maintenanceMode: true });
    renderRoutes(routes, '/admin/settings');
    await userEvent.click(await screen.findByRole('switch', { name: 'Maintenance mode' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ maintenanceMode: true, registrationOpen: true }),
      ),
    );
  });

  it('keeps non-admins out of the admin area', async () => {
    useAuthStore.getState().setSession(testSession());
    const dash = vi.spyOn(adminApi, 'dashboard');
    renderRoutes(routes, '/admin');
    await waitFor(() => expect(screen.queryByText('Platform overview')).not.toBeInTheDocument());
    expect(dash).not.toHaveBeenCalled();
  });
});
