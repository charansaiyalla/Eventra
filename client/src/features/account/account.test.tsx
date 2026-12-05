import type { SessionSummary } from '@eventra/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { authApi } from '@/features/auth/api';
import { apiClient } from '@/lib/api/api-client';
import { ApiError } from '@/lib/api/api-error';
import { timeAgo } from '@/lib/time';
import { useAuthStore } from '@/stores/auth-store';
import { testSession, testUser } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { accountApi } from './api';

const profile = testUser({
  phone: '+919876543210',
  city: 'Hyderabad',
  countryCode: 'IN',
  bio: 'Live music fan',
});

beforeEach(() => {
  useAuthStore.getState().setSession(testSession('t', profile));
  vi.spyOn(accountApi, 'profile').mockResolvedValue(profile);
  vi.spyOn(accountApi, 'capabilities').mockResolvedValue({
    googleEnabled: false,
    avatarUploadsEnabled: false,
  });
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: {}, meta: { requestId: 'x' } },
  });
});
afterEach(() => vi.restoreAllMocks());

describe('profile pages', () => {
  it('shows profile details and verification status', async () => {
    renderRoutes(routes, '/account/profile');

    expect(await screen.findByRole('heading', { name: 'Asha Verma' })).toBeInTheDocument();
    expect(screen.getByText('+919876543210')).toBeInTheDocument();
    expect(screen.getByText('Hyderabad, IN')).toBeInTheDocument();
    expect(screen.getByText('Verified')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Edit profile/ })).toHaveAttribute(
      'href',
      '/account/profile/edit',
    );
  });

  it('validates and saves profile edits with normalized values', async () => {
    const update = vi
      .spyOn(accountApi, 'update')
      .mockResolvedValue({ ...profile, name: 'Asha V.', bio: null });
    const user = userEvent.setup();
    const { router } = renderRoutes(routes, '/account/profile/edit');

    const phone = await screen.findByLabelText('Phone');
    await waitFor(() => expect(phone).toHaveValue('+919876543210'));
    await user.clear(phone);
    await user.type(phone, '12345');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/international format/)).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();

    await user.clear(phone);
    await user.type(phone, '+919876543210');
    await user.clear(screen.getByLabelText(/Full name/));
    await user.type(screen.getByLabelText(/Full name/), 'Asha V.');
    await user.clear(screen.getByLabelText('Bio'));
    await user.clear(screen.getByLabelText('Country code'));
    await user.type(screen.getByLabelText('Country code'), 'in');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/account/profile'));
    expect(update).toHaveBeenCalledWith({
      name: 'Asha V.',
      phone: '+919876543210',
      city: 'Hyderabad',
      countryCode: 'IN',
      bio: null,
    });
    expect(useAuthStore.getState().user?.name).toBe('Asha V.');
  });

  it('hides photo upload when uploads are not available', async () => {
    renderRoutes(routes, '/account/profile/edit');
    expect(await screen.findByText('Profile photos are not available yet.')).toBeInTheDocument();
  });
});

describe('security settings', () => {
  it('shows a wrong current password on the right field', async () => {
    vi.spyOn(accountApi, 'changePassword').mockRejectedValue(
      new ApiError({
        status: 401,
        code: 'INVALID_PASSWORD',
        message: 'Your current password is incorrect',
      }),
    );
    const user = userEvent.setup();
    renderRoutes(routes, '/account/settings/security');

    await user.type(await screen.findByLabelText('Current password'), 'wrong-pass-1');
    await user.type(screen.getByLabelText('New password'), 'brand-New-pass-42');
    await user.type(screen.getByLabelText('Confirm new password'), 'brand-New-pass-42');
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByText('Your current password is incorrect')).toBeInTheDocument();
    expect(screen.getByLabelText('Current password')).toHaveAttribute('aria-invalid', 'true');
  });

  it('tells Google-only users how to set a password', async () => {
    useAuthStore.getState().setUser(testUser({ hasPassword: false, googleLinked: true }));
    renderRoutes(routes, '/account/settings/security');

    expect(await screen.findByText('You sign in with Google')).toBeInTheDocument();
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
  });
});

describe('sessions', () => {
  const sessions: SessionSummary[] = [
    {
      id: 's1',
      current: true,
      authMethod: 'password',
      device: { browser: 'Chrome', os: 'Windows', type: 'desktop' },
      ipAddress: '203.0.113.x',
      createdAt: new Date(Date.now() - 3_600_000).toISOString(),
      lastUsedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    },
    {
      id: 's2',
      current: false,
      authMethod: 'google',
      device: { browser: 'Safari', os: 'iOS', type: 'mobile' },
      ipAddress: null,
      createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      lastUsedAt: new Date(Date.now() - 86_400_000).toISOString(),
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    },
  ];

  it('lists devices, marks this one and signs out others', async () => {
    vi.spyOn(authApi, 'sessions').mockResolvedValue(sessions);
    const revoke = vi.spyOn(authApi, 'revokeSession').mockResolvedValue(null);
    const revokeOthers = vi.spyOn(authApi, 'revokeOtherSessions').mockResolvedValue({ revoked: 1 });
    const user = userEvent.setup();
    renderRoutes(routes, '/account/settings/sessions');

    const current = (await screen.findByText(/Chrome on Windows/)).closest('li')!;
    expect(within(current).getByText('This device')).toBeInTheDocument();
    expect(within(current).queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();

    const phone = screen.getByText(/Safari on iOS/).closest('li')!;
    await user.click(within(phone).getByRole('button', { name: 'Sign out' }));
    expect(revoke).toHaveBeenCalledWith('s2');

    await user.click(screen.getByRole('button', { name: 'Sign out of all other devices' }));
    expect(revokeOthers).toHaveBeenCalledTimes(1);
  });
});

describe('account deletion', () => {
  it('requires the typed confirmation and password before deleting', async () => {
    const request = vi
      .spyOn(accountApi, 'requestDeletion')
      .mockResolvedValue({ scheduledFor: '2027-01-01T00:00:00Z' });
    vi.spyOn(authApi, 'logout').mockResolvedValue(null);
    const user = userEvent.setup();
    const { router } = renderRoutes(routes, '/account/settings/account');

    await user.click(await screen.findByRole('button', { name: 'Delete account…' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete your account?' });
    const confirm = within(dialog).getByRole('button', { name: 'Delete account' });
    expect(confirm).toBeDisabled();

    await user.type(within(dialog).getByLabelText('Current password'), 'correct-Horse-9');
    await user.type(within(dialog).getByLabelText('Type "DELETE" to confirm'), 'delete');
    expect(confirm).toBeDisabled(); // case-sensitive

    await user.clear(within(dialog).getByLabelText('Type "DELETE" to confirm'));
    await user.type(within(dialog).getByLabelText('Type "DELETE" to confirm'), 'DELETE');
    await user.click(confirm);

    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(request).toHaveBeenCalledWith({ password: 'correct-Horse-9', confirmation: 'DELETE' });
    expect(useAuthStore.getState().status).toBe('anonymous');
  });

  it('starts focused on keeping the account', async () => {
    const user = userEvent.setup();
    renderRoutes(routes, '/account/settings/account');

    await user.click(await screen.findByRole('button', { name: 'Delete account…' }));
    await user.click(screen.getByRole('button', { name: 'Keep my account' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

describe('timeAgo', () => {
  it('formats approximate relative times', () => {
    const now = Date.parse('2026-06-01T12:00:00Z');
    expect(timeAgo('2026-06-01T11:59:50Z', now)).toBe('just now');
    expect(timeAgo('2026-06-01T11:55:00Z', now)).toBe('5 minutes ago');
    expect(timeAgo('2026-05-31T12:00:00Z', now)).toBe('yesterday');
  });
});
