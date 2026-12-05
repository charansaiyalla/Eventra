import type { Category, TicketType } from '@eventra/shared';
import request from 'supertest';

import { bearer, type AuthHarness, type SignedIn } from './auth-harness.js';

const CONTEXT = { ipAddress: '127.0.0.1', userAgent: null, requestId: 'test' } as never;

/** Creates a category directly through the service (admin API is tested separately). */
export async function createCategory(
  h: AuthHarness,
  name: string,
  parentId?: string,
): Promise<Category> {
  return h.services.categories.create(
    '000000000000000000000000',
    { name, parentId: parentId ?? null },
    CONTEXT,
  );
}

/** A body that passes every publish check. Starts in a week, lasts three hours. */
export function completeEventBody(categoryId: string, startInDays = 7): Record<string, unknown> {
  const startsAt = new Date(Date.now() + startInDays * 86_400_000);
  startsAt.setUTCMinutes(0, 0, 0);
  const endsAt = new Date(startsAt.getTime() + 3 * 3_600_000);
  return {
    title: 'Midnight Jazz Session',
    summary: 'An evening of live jazz in the old city',
    description: 'Three sets of live jazz with guest musicians, food stalls and a late bar.',
    categoryId,
    tags: ['jazz', 'live'],
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    timezone: 'Asia/Kolkata',
    location: {
      type: 'offline',
      venueName: 'Lamakaan',
      addressLine: 'Road No. 1, Banjara Hills',
      city: 'Hyderabad',
      stateCode: 'TG',
      countryCode: 'IN',
      postalCode: '500034',
    },
  };
}

/** Adds a ticket type through the API (publishing requires one). */
export async function addTicketType(
  h: AuthHarness,
  actor: SignedIn,
  organizationId: string,
  eventId: string,
  body: Record<string, unknown> = {},
): Promise<TicketType> {
  const res = await request(h.app)
    .post(`/api/v1/organizations/${organizationId}/events/${eventId}/tickets`)
    .set(bearer(actor))
    .send({ name: 'General admission', price: 49_900, capacity: 100, ...body })
    .expect(201);
  return (res.body as { data: TicketType }).data;
}
