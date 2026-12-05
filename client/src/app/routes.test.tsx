import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/lib/api/api-client';
import { customerApi } from '@/features/customer/api';
import { orgApi } from '@/features/organizations/api';
import { useAuthStore } from '@/stores/auth-store';
import { testSession } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { routes } from './routes';

beforeEach(() => {
  // A signed-in user without organizations sees organizer onboarding.
  vi.spyOn(orgApi, 'mine').mockResolvedValue([]);
  vi.spyOn(customerApi, 'dashboard').mockResolvedValue({
    wishlist: { count: 0, upcoming: [] },
    upcomingBookings: [],
    recentActivity: [],
  });
  // The public footer checks API health; answer it without a network.
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: { status: 'healthy' }, meta: { requestId: 'x' } },
  });
});

afterEach(() => {
  document.title = '';
  useAuthStore.setState({ status: 'unknown', user: null, accessToken: null });
});

function signInAs(platformRole: 'user' | 'super_admin' = 'user') {
  useAuthStore.getState().setSession(testSession('test-token', { platformRole }));
}

describe('routing', () => {
  it('lazy-loads the public home page inside the public layout', async () => {
    renderRoutes(routes, '/');

    expect(
      await screen.findByRole('heading', { level: 1, name: /find the night/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main');
    await waitFor(() => expect(document.title).toBe('Discover live events · Eventra'));
  });

  it('shows the not-found page for unknown paths', async () => {
    renderRoutes(routes, '/definitely/not/here');

    expect(
      await screen.findByRole('heading', { name: /isn't on the lineup/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
  });

  it.each([
    ['/account', 'Hi, Asha', 'My account'],
    ['/organizer', 'Host events on Eventra', 'Organizer'],
    ['/admin', 'Platform overview', 'Super Admin'],
  ])('renders %s inside the application shell', async (path, heading, title) => {
    signInAs('super_admin');
    renderRoutes(routes, path);

    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    expect(screen.getAllByRole('navigation', { name: 'Main' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Open navigation' })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe(`${title} · Eventra`));
  });

  it('sends anonymous visitors of protected areas to sign in, keeping the destination', async () => {
    useAuthStore.getState().clear();
    const { router } = renderRoutes(routes, '/organizer?tab=team');

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent('/organizer?tab=team')}`);
  });

  it('shows a loader while the session is being restored', async () => {
    renderRoutes(routes, '/account');
    expect(
      await screen.findByRole('status', { name: 'Restoring your session' }),
    ).toBeInTheDocument();
  });

  it('keeps non-admins out of the Super Admin area (UI only; the API enforces)', async () => {
    signInAs('user');
    const { router } = renderRoutes(routes, '/admin');

    expect(await screen.findByRole('heading', { name: 'Hi, Asha' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/account');
  });

  it('sends signed-in users away from the sign-in page', async () => {
    signInAs();
    const { router } = renderRoutes(routes, '/login?next=/organizer');

    expect(
      await screen.findByRole('heading', { name: 'Host events on Eventra' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/organizer');
  });

  it('renders the route error boundary when a route throws', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Boom = () => {
      throw new Error('kaboom');
    };

    renderRoutes([{ path: '/', element: <Boom />, errorElement: routes[0]!.errorElement }], '/');

    expect(
      await screen.findByRole('heading', { name: 'Something went wrong' }),
    ).toBeInTheDocument();
    expect(screen.getByText('kaboom')).toBeInTheDocument(); // dev shows the message
    consoleError.mockRestore();
  });
});
