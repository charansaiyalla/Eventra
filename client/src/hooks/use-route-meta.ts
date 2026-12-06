import { APP_NAME } from '@eventra/shared';
import { useEffect } from 'react';
import { useLocation, useMatches } from 'react-router';

import { applySeo } from '@/lib/seo';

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

/**
 * Keeps document.title and the head metadata (description, canonical, robots)
 * in sync with the matched routes. Layouts of private areas pass `noindex`.
 */
export function useDocumentTitle(options: { noindex?: boolean } = {}): void {
  const matches = useMatches();
  const { pathname } = useLocation();
  const handles = [...matches]
    .reverse()
    .map((match) => (isRouteHandle(match.handle) ? match.handle : undefined))
    .filter((h) => h !== undefined);
  const title = handles.map((h) => h.title).find(Boolean);
  const description = handles.map((h) => h.description).find(Boolean);
  const noindex = Boolean(options.noindex) || handles.some((h) => h.noindex);
  const pageManaged = handles.some((h) => h.seo === 'page');

  useEffect(() => {
    // Pages that manage their own metadata set the title from their data.
    if (pageManaged) return;
    document.title = title ? `${title} · ${APP_NAME}` : `${APP_NAME} · Discover live events`;
  }, [title, pageManaged]);

  useEffect(() => {
    if (pageManaged) return;
    return applySeo({ description, noindex, canonicalPath: pathname });
  }, [pageManaged, description, noindex, pathname, title]);
}
