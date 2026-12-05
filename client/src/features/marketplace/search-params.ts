import {
  EVENT_LOCATION_TYPES,
  EVENT_SORTS,
  type DiscoveryFilters,
  type EventSort,
} from '@eventra/shared';

/*
 * Search filters <-> URL query string, so results can be shared, bookmarked
 * and survive a refresh. The URL mirrors the API (prices in paise); anything
 * invalid in a hand-edited URL is simply ignored.
 */

const bool = (value: string | null) =>
  value === 'true' ? true : value === 'false' ? false : undefined;
const int = (value: string | null) => {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  return Number(value);
};
const date = (value: string | null) =>
  value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;

export function filtersFromParams(params: URLSearchParams): DiscoveryFilters {
  const type = params.get('type');
  const sort = params.get('sort');
  const filters: DiscoveryFilters = {
    q: params.get('q')?.trim() || undefined,
    category: params.get('category') || undefined,
    city: params.get('city')?.trim() || undefined,
    from: date(params.get('from')),
    to: date(params.get('to')),
    type: EVENT_LOCATION_TYPES.includes(type as never)
      ? (type as DiscoveryFilters['type'])
      : undefined,
    minPrice: int(params.get('minPrice')),
    maxPrice: int(params.get('maxPrice')),
    free: bool(params.get('free')),
    available: bool(params.get('available')) || undefined,
    featured: bool(params.get('featured')) || undefined,
    sort: EVENT_SORTS.includes(sort as never) ? (sort as EventSort) : undefined,
    page: Math.min(100, Math.max(1, int(params.get('page')) ?? 1)),
    limit: 12,
  };
  return Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined));
}

export function paramsFromFilters(filters: DiscoveryFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === '' || key === 'limit') continue;
    if (key === 'page' && value === 1) continue;
    params.set(key, String(value));
  }
  return params;
}

/** Filters that narrow results (for "active filter" chips and "clear all"). */
export const FILTER_KEYS = [
  'q',
  'category',
  'city',
  'from',
  'to',
  'type',
  'minPrice',
  'maxPrice',
  'free',
  'available',
  'featured',
] as const satisfies readonly (keyof DiscoveryFilters)[];

const iso = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Date presets in the visitor's local calendar. */
export function datePreset(
  preset: 'today' | 'weekend' | 'week',
  now = new Date(),
): { from: string; to: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (preset === 'today') return { from: iso(today), to: iso(today) };
  if (preset === 'week')
    return { from: iso(today), to: iso(new Date(today.getTime() + 6 * 86_400_000)) };
  const day = today.getDay(); // 0 Sun … 6 Sat
  const saturday = new Date(today.getTime() + ((6 - day + 7) % 7) * 86_400_000);
  const from = day === 0 ? today : day === 6 ? today : saturday;
  const sunday = day === 0 ? today : new Date(saturday.getTime() + 86_400_000);
  return { from: iso(from), to: iso(sunday) };
}
