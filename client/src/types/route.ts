/** Metadata attached to routes via `handle` (read with useMatches). */
export interface RouteHandle {
  /** Document title segment, e.g. "Settings" -> "Settings · Eventra". */
  title?: string;
  /** Breadcrumb label. Routes without one are skipped in breadcrumbs. */
  breadcrumb?: string;
  /** Meta description for public pages. */
  description?: string;
  /** Keep this page (and its children) out of search results. */
  noindex?: boolean;
  /** The page sets its own SEO metadata (e.g. from loaded data) with useSeo. */
  seo?: 'page';
}

export function isRouteHandle(value: unknown): value is RouteHandle {
  return typeof value === 'object' && value !== null;
}
