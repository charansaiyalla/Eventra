import type { AuthSessionResponse } from '@eventra/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '@/app/query-client';
import { ApiError } from '@/lib/api/api-error';
import { useAuthStore } from '@/stores/auth-store';

import { authApi } from './api';
import { estimatePasswordStrength } from './password-strength';
import { safeRedirectPath } from './redirect';
import { refreshSession, resetSessionStateForTests, restoreSession } from './session';

const session = (token: string): AuthSessionResponse => ({
  accessToken: token,
  expiresIn: 900,
  user: {
    id: 'u1',
    name: 'Asha',
    email: 'asha@example.com',
    emailVerified: true,
    status: 'active',
    platformRole: 'user',
    hasPassword: true,
    googleLinked: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
});

const apiError = (code: string) => new ApiError({ message: code, status: 401, code });

beforeEach(() => {
  resetSessionStateForTests();
  useAuthStore.setState({
    status: 'unknown',
    user: null,
    accessToken: null,
    sessionEndedReason: null,
  });
});
afterEach(() => vi.restoreAllMocks());

describe('session refresh', () => {
  it('shares one refresh request between concurrent callers', async () => {
    const refresh = vi
      .spyOn(authApi, 'refresh')
      .mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve(session('fresh')), 10)),
      );

    const tokens = await Promise.all([refreshSession(), refreshSession(), refreshSession()]);

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(tokens).toEqual(['fresh', 'fresh', 'fresh']);
    expect(useAuthStore.getState()).toMatchObject({
      status: 'authenticated',
      accessToken: 'fresh',
    });
  });

  it('retries once when another tab rotated the cookie first', async () => {
    const refresh = vi
      .spyOn(authApi, 'refresh')
      .mockRejectedValueOnce(apiError('REFRESH_TOKEN_ROTATED'))
      .mockResolvedValueOnce(session('after-race'));

    expect(await refreshSession()).toBe('after-race');
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('gives up on other refresh failures', async () => {
    vi.spyOn(authApi, 'refresh').mockRejectedValue(apiError('SESSION_REVOKED'));
    expect(await refreshSession()).toBeNull();
  });

  it('restores the session once per page load, or marks the visitor anonymous', async () => {
    const refresh = vi
      .spyOn(authApi, 'refresh')
      .mockRejectedValue(apiError('REFRESH_TOKEN_MISSING'));

    await Promise.all([restoreSession(), restoreSession()]);
    await restoreSession();

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState()).toMatchObject({ status: 'anonymous', accessToken: null });
  });

  it('never writes tokens to browser storage', async () => {
    vi.spyOn(authApi, 'refresh').mockResolvedValue(session('in-memory-only'));
    const setItem = vi.spyOn(Storage.prototype, 'setItem');

    await refreshSession();

    expect(setItem.mock.calls.flat().join(' ')).not.toContain('in-memory-only');
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('in-memory-only');
  });
});

describe('logout and expiry', () => {
  it('clears user state and cached server data on logout even if the API call fails', async () => {
    useAuthStore.getState().setSession(session('t'));
    queryClient.setQueryData(['private'], { secret: true });
    vi.spyOn(authApi, 'logout').mockRejectedValue(new Error('offline'));
    const { logout } = await import('./session');

    await logout().catch(() => undefined);

    expect(useAuthStore.getState()).toMatchObject({
      status: 'anonymous',
      user: null,
      accessToken: null,
    });
    expect(queryClient.getQueryData(['private'])).toBeUndefined();
  });
});

describe('password strength', () => {
  it.each([
    ['', 0, 'Too short'],
    ['abc1', 1, 'Too short'],
    ['abcdefghijk', 1, 'Weak'],
    ['password123', 1, 'Weak'],
    ['correcthorse9', 1, 'Weak'],
    ['Correct-horse9', 4, 'Strong'],
    ['correct horse battery 9', 4, 'Strong'], // long passphrase
    ['correcthorse1x', 2, 'Fair'],
  ])('%j scores %i (%s)', (password, score, label) => {
    expect(estimatePasswordStrength(password)).toMatchObject({ score, label });
  });
});

describe('safeRedirectPath', () => {
  it('allows only same-app paths', () => {
    expect(safeRedirectPath('/organizer?tab=team')).toBe('/organizer?tab=team');
    expect(safeRedirectPath('https://evil.example.com')).toBe('/account');
    expect(safeRedirectPath('//evil.example.com')).toBe('/account');
    expect(safeRedirectPath('/\\evil.example.com')).toBe('/account');
    expect(safeRedirectPath(null)).toBe('/account');
  });
});
