/** Metadata attached to routes via `handle` (read with useMatches). */
export interface RouteHandle {
  /** Document title segment, e.g. "Settings" -> "Settings · Eventra". */
  title?: string;
  /** Breadcrumb label. Routes without one are skipped in breadcrumbs. */
  breadcrumb?: string;
}

export function isRouteHandle(value: unknown): value is RouteHandle {
  return typeof value === 'object' && value !== null;
}
