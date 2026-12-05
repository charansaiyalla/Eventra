import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/lib/api/api-client';
import { renderRoutes } from '@/test/render';

import { routes } from './routes';

beforeEach(() => {
  // The public footer checks API health; answer it without a network.
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: { status: 'healthy' }, meta: { requestId: 'x' } },
  });
});

afterEach(() => {
  document.title = '';
});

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
    ['/account', 'Welcome back', 'My account'],
    ['/organizer', 'Organizer dashboard', 'Organizer'],
    ['/admin', 'Platform overview', 'Super Admin'],
  ])('renders %s inside the application shell', async (path, heading, title) => {
    renderRoutes(routes, path);

    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    expect(screen.getAllByRole('navigation', { name: 'Main' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Open navigation' })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe(`${title} · Eventra`));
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
