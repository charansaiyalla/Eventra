import { QueryClient } from '@tanstack/react-query';
import { render, type RenderResult } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';

import { Providers } from '@/app/providers';

export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
}

/** Renders a component inside the real app providers. */
export function renderWithProviders(
  ui: ReactElement,
  queryClient = createTestQueryClient(),
): RenderResult {
  return render(<Providers queryClient={queryClient}>{ui}</Providers>);
}

/** Renders a route tree at `path` with the real providers and an in-memory router. */
export function renderRoutes(
  routes: RouteObject[],
  path: string,
  queryClient = createTestQueryClient(),
) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const result = render(
    <Providers queryClient={queryClient}>
      <RouterProvider router={router} />
    </Providers>,
  );
  return { ...result, router };
}
