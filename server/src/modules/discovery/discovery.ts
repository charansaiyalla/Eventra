import {
  EVENT_LOCATION_TYPES,
  EVENT_SORTS,
  MAX_PAGE_SIZE,
  cityKey,
  type DiscoveryFilters,
  type EventSort,
} from '@eventra/shared';
import type { Types } from 'mongoose';
import { z } from 'zod';

import { queryBoolean, slugSchema, text } from '../../utils/schemas.js';

/*
 * Reusable public-discovery query primitives. They build MongoDB filters over
 * the denormalized fields every public event carries (see event.model.ts):
 *
 *   status, visibility, startsAt, endsAt, categoryIds, organizationId,
 *   location.type / cityKey / countryCode, isFeatured, publishedAt,
 *   pricing.minPrice / maxPrice (paise), pricing.available (tickets left > 0)
 *
 * Every query is bounded (page size <= MAX_PAGE_SIZE, page <= 100), starts
 * with the equality prefix of a compound index, and uses the text index for
 * search rather than unanchored regular expressions.
 */

export const MAX_DISCOVERY_PAGE = 100;
const MAX_PRICE_PAISE = 100_000_000; // ₹10 lakh

const isoDate = z.iso.datetime({ offset: true }).or(z.iso.date());

export const discoveryQuerySchema = z
  .object({
    q: text(1, 100).optional(),
    category: slugSchema.optional(),
    city: text(1, 80).optional(),
    countryCode: z
      .string()
      .regex(/^[A-Za-z]{2}$/)
      .transform((value) => value.toUpperCase())
      .optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    type: z.enum(EVENT_LOCATION_TYPES).optional(),
    minPrice: z.coerce.number().int().min(0).max(MAX_PRICE_PAISE).optional(),
    maxPrice: z.coerce.number().int().min(0).max(MAX_PRICE_PAISE).optional(),
    free: queryBoolean.optional(),
    available: queryBoolean.optional(),
    featured: queryBoolean.optional(),
    organizer: slugSchema.optional(),
    sort: z.enum(EVENT_SORTS).optional(),
    page: z.coerce.number().int().min(1).max(MAX_DISCOVERY_PAGE).prefault(1),
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).prefault(12),
  })
  .refine((v) => v.minPrice === undefined || v.maxPrice === undefined || v.minPrice <= v.maxPrice, {
    message: 'minPrice must not exceed maxPrice',
    path: ['minPrice'],
  })
  .refine((v) => !v.from || !v.to || new Date(v.from) <= endOfDay(v.to), {
    message: '"from" must be before "to"',
    path: ['from'],
  });

export type DiscoveryQuery = z.output<typeof discoveryQuerySchema>;

/** A date-only "to" (YYYY-MM-DD) includes that whole day (UTC). */
function endOfDay(value: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T23:59:59.999Z`) : new Date(value);
}

/** Only these events are ever visible publicly. */
export function publicEligibility(now: Date): Record<string, unknown> {
  return {
    status: 'published',
    visibility: 'public',
    endsAt: { $gt: now },
    // Suspended by platform moderation: hidden from every public surface.
    'moderation.suspendedAt': null,
  };
}

export interface ResolvedRefs {
  /** Category + active children ids for `category` (empty array: matches nothing). */
  categoryIds?: Types.ObjectId[];
  /** Organization id for `organizer` (null: matches nothing). */
  organizationId?: Types.ObjectId | null;
}

export interface BuiltQuery {
  filter: Record<string, unknown>;
  sort: Record<string, 1 | -1 | { $meta: 'textScore' }>;
  projection: Record<string, unknown> | undefined;
  skip: number;
  limit: number;
  page: number;
  /** The filter can't match anything (unknown category / organizer); skip the query. */
  empty: boolean;
}

export function buildDiscoveryQuery(
  input: DiscoveryFilters & { page: number; limit: number },
  refs: ResolvedRefs,
  now = new Date(),
): BuiltQuery {
  const filter: Record<string, unknown> = publicEligibility(now);
  let empty = false;

  if (input.q) filter.$text = { $search: input.q };

  if (input.category !== undefined) {
    const ids = refs.categoryIds ?? [];
    if (ids.length === 0) empty = true;
    filter.categoryIds = { $in: ids };
  }
  if (input.organizer !== undefined) {
    if (!refs.organizationId) empty = true;
    filter.organizationId = refs.organizationId ?? null;
  }
  if (input.city) {
    const key = cityKey(input.city);
    if (!key) empty = true;
    filter['location.cityKey'] = key;
  }
  if (input.countryCode) filter['location.countryCode'] = input.countryCode;
  if (input.type) filter['location.type'] = input.type;
  if (input.featured) filter.isFeatured = true;

  // Date window: events overlapping [from, to].
  if (input.from) filter.endsAt = { $gt: maxDate(now, new Date(input.from)) };
  if (input.to) filter.startsAt = { $lte: endOfDay(input.to) };

  // Price: the cheapest available ticket ("from ₹X") falls in range.
  const price: Record<string, number> = {};
  if (input.free === true) {
    price.$eq = 0;
  } else {
    if (input.free === false) price.$gt = 0;
    if (input.minPrice !== undefined) price.$gte = input.minPrice;
    if (input.maxPrice !== undefined) price.$lte = input.maxPrice;
  }
  if (Object.keys(price).length > 0) filter['pricing.minPrice'] = price;
  if (input.available) filter['pricing.available'] = true;

  const sortKey: EventSort = input.sort ?? (input.q ? 'relevance' : 'upcoming');
  const sort = buildSort(sortKey, Boolean(input.q));

  return {
    filter,
    sort,
    projection: input.q ? { score: { $meta: 'textScore' } } : undefined,
    skip: (input.page - 1) * input.limit,
    limit: input.limit,
    page: input.page,
    empty,
  };
}

function maxDate(a: Date, b: Date): Date {
  return a > b ? a : b;
}

/** Every sort ends with `_id` so pages are stable when keys tie. */
export function buildSort(sort: EventSort, hasText: boolean): BuiltQuery['sort'] {
  switch (sort) {
    case 'relevance':
      return hasText
        ? { score: { $meta: 'textScore' }, startsAt: 1, _id: 1 }
        : { startsAt: 1, _id: 1 };
    case 'recent':
      return { publishedAt: -1, _id: -1 };
    case 'price_asc':
      return { 'pricing.minPrice': 1, startsAt: 1, _id: 1 };
    case 'price_desc':
      return { 'pricing.minPrice': -1, startsAt: 1, _id: 1 };
    case 'upcoming':
    default:
      return { startsAt: 1, _id: 1 };
  }
}
