import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import {
  buildDiscoveryQuery,
  discoveryQuerySchema,
} from '../../src/modules/discovery/discovery.js';
import {
  eventLocationInputSchema,
  normalizeLocation,
  toStoredLocation,
} from '../../src/modules/locations/location.js';

const NOW = new Date('2026-12-01T10:00:00.000Z');

describe('location validation and normalization', () => {
  it('normalizes an Indian offline address and derives the display fields', () => {
    const parsed = eventLocationInputSchema.parse({
      type: 'offline',
      venueName: 'Shilpakala Vedika',
      addressLine: 'HITEC City',
      area: 'madhapur',
      city: '  hyderabad ',
      stateCode: 'tg',
      countryCode: 'in',
      postalCode: '500081',
      coordinates: { latitude: 17.4504, longitude: 78.3808 },
    });
    const location = normalizeLocation(parsed);
    expect(location).toMatchObject({
      city: 'Hyderabad',
      cityKey: 'hyderabad',
      area: 'Madhapur',
      stateCode: 'TG',
      state: 'Telangana',
      countryCode: 'IN',
      formattedAddress:
        'Shilpakala Vedika, HITEC City, Madhapur, Hyderabad, Telangana 500081, India',
      onlinePlatform: null,
    });
    expect(toStoredLocation(location).geo).toEqual({
      type: 'Point',
      coordinates: [78.3808, 17.4504],
    });
  });

  it('rejects incomplete or invalid physical addresses', () => {
    const result = eventLocationInputSchema.safeParse({
      type: 'hybrid',
      countryCode: 'IN',
      stateCode: 'XX',
      postalCode: '012345',
    });
    expect(result.success).toBe(false);
    const paths = result.error!.issues.map((issue) => issue.path.join('.'));
    expect(paths).toEqual(expect.arrayContaining(['city', 'stateCode', 'postalCode']));
  });

  it('rejects unsupported countries and out-of-range coordinates', () => {
    expect(
      eventLocationInputSchema.safeParse({ type: 'offline', city: 'Paris', countryCode: 'FR' })
        .success,
    ).toBe(false);
    expect(
      eventLocationInputSchema.safeParse({
        type: 'offline',
        city: 'Pune',
        countryCode: 'IN',
        coordinates: { latitude: 91, longitude: 0 },
      }).success,
    ).toBe(false);
  });

  it('drops address fields for online events and never invents coordinates', () => {
    const location = normalizeLocation(
      eventLocationInputSchema.parse({ type: 'online', city: 'Pune', onlinePlatform: 'Zoom' }),
    );
    expect(location).toMatchObject({
      type: 'online',
      city: null,
      cityKey: null,
      coordinates: null,
      onlinePlatform: 'Zoom',
    });
    expect(toStoredLocation(location).geo).toBeUndefined();
  });
});

describe('discovery query builder', () => {
  const build = (query: Record<string, unknown>, refs = {}) =>
    buildDiscoveryQuery(discoveryQuerySchema.parse(query), refs, NOW);

  it('always restricts to published, public, unsuspended, not-yet-ended events', () => {
    const { filter, sort, limit, skip } = build({});
    expect(filter).toEqual({
      status: 'published',
      visibility: 'public',
      endsAt: { $gt: NOW },
      'moderation.suspendedAt': null,
    });
    expect(sort).toEqual({ startsAt: 1, _id: 1 });
    expect({ limit, skip }).toEqual({ limit: 12, skip: 0 });
  });

  it('combines category, city, type, date, price and availability filters', () => {
    const ids = [new Types.ObjectId(), new Types.ObjectId()];
    const { filter, empty } = build(
      {
        category: 'music',
        city: 'Navi Mumbai',
        type: 'offline',
        from: '2026-12-20',
        to: '2026-12-31',
        minPrice: '50000',
        maxPrice: '200000',
        available: 'true',
        featured: '1',
      },
      { categoryIds: ids },
    );
    expect(empty).toBe(false);
    expect(filter).toMatchObject({
      categoryIds: { $in: ids },
      'location.cityKey': 'navi-mumbai',
      'location.type': 'offline',
      endsAt: { $gt: new Date('2026-12-20') },
      startsAt: { $lte: new Date('2026-12-31T23:59:59.999Z') },
      'pricing.minPrice': { $gte: 50000, $lte: 200000 },
      'pricing.available': true,
      isFeatured: true,
    });
  });

  it('treats free=true as price zero and free=false as paid', () => {
    expect(build({ free: 'true', minPrice: '100' }).filter['pricing.minPrice']).toEqual({ $eq: 0 });
    expect(build({ free: 'false' }).filter['pricing.minPrice']).toEqual({ $gt: 0 });
  });

  it('uses the text index for search and sorts by relevance by default', () => {
    const { filter, sort, projection } = build({ q: 'jazz night' });
    expect(filter.$text).toEqual({ $search: 'jazz night' });
    expect(sort).toEqual({ score: { $meta: 'textScore' }, startsAt: 1, _id: 1 });
    expect(projection).toEqual({ score: { $meta: 'textScore' } });
  });

  it('marks unknown categories / organizers as matching nothing', () => {
    expect(build({ category: 'nope' }, { categoryIds: [] }).empty).toBe(true);
    expect(build({ organizer: 'nobody' }, { organizationId: null }).empty).toBe(true);
  });

  it('bounds paging and validates ranges', () => {
    expect(discoveryQuerySchema.safeParse({ limit: '500' }).success).toBe(false);
    expect(discoveryQuerySchema.safeParse({ page: '101' }).success).toBe(false);
    expect(discoveryQuerySchema.safeParse({ minPrice: '10', maxPrice: '5' }).success).toBe(false);
    expect(discoveryQuerySchema.safeParse({ from: '2026-12-10', to: '2026-12-01' }).success).toBe(
      false,
    );
    expect(build({ page: '3', limit: '10' })).toMatchObject({ skip: 20, limit: 10 });
  });

  it('gives every sort a stable tiebreaker', () => {
    for (const sort of ['upcoming', 'recent', 'price_asc', 'price_desc'] as const) {
      expect(Object.keys(build({ sort }).sort)).toContain('_id');
    }
  });
});
