import { APP_NAME } from '@eventra/shared';
import { useEffect } from 'react';
import { useMatches } from 'react-router';

import { isRouteHandle } from '@/types/route';

export interface Crumb {
  label: string;
  to: string;
}

/** Breadcrumbs from the `handle.breadcrumb` of every matched route. */
export function useBreadcrumbs(): Crumb[] {
  return useMatches().flatMap((match) =>
    isRouteHandle(match.handle) && match.handle.breadcrumb
      ? [{ label: match.handle.breadcrumb, to: match.pathname }]
      : [],
  );
}

/** Keeps document.title in sync with the deepest route that declares a title. */
export function useDocumentTitle(): void {
  const matches = useMatches();
  const title = [...matches]
    .reverse()
    .map((match) => (isRouteHandle(match.handle) ? match.handle.title : undefined))
    .find(Boolean);

  useEffect(() => {
    document.title = title ? `${title} · ${APP_NAME}` : `${APP_NAME} · Discover live events`;
  }, [title]);
}
