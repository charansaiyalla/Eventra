import type {
  ApiErrorResponse,
  Organization,
  OrganizerEvent,
  OrganizerProfile,
  PaginationMeta,
  PublicEventDetail,
  PublicEventSummary,
} from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { OrganizationModel } from '../../src/modules/organizations/organization.model.js';

import {
  bearer,
  createAuthHarness,
  signUpAndLogin,
  type AuthHarness,
  type SignedIn,
} from './helpers/auth-harness.js';
import { useTestDatabase } from './helpers/db.js';
import { addTicketType, completeEventBody, createCategory } from './helpers/event-harness.js';
import { createOrganization } from './helpers/org-harness.js';

useTestDatabase('search');

let h: AuthHarness;
let owner: SignedIn;
let org: Organization;
let music: string;
let comedy: string;
let concerts: string;

beforeEach(async () => {
  h = createAuthHarness();
  owner = await signUpAndLogin(h, 'owner@example.com', { name: 'Olivia Owner' });
  org = await createOrganization(h, owner);
  music = (await createCategory(h, 'Music')).id;
  concerts = (await createCategory(h, 'Concerts', music)).id;
  comedy = (await createCategory(h, 'Comedy')).id;
});

const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const list = (res: request.Response) => (res.body as { data: PublicEventSummary[] }).data;
const meta = (res: request.Response) =>
  (res.body as { meta: { pagination: PaginationMeta } }).meta.pagination;

async function publish(
  overrides: Record<string, unknown>,
  tickets: Record<string, unknown>[] = [{ price: 49_900 }],
): Promise<OrganizerEvent> {
  const event = (
    (
      await request(h.app)
        .post(`/api/v1/organizations/${org.id}/events`)
        .set(bearer(owner))
        .send({ ...completeEventBody(music), ...overrides })
        .expect(201)
    ).body as { data: OrganizerEvent }
  ).data;
  for (const [i, t] of tickets.entries())
    await addTicketType(h, owner, org.id, event.id, { name: `T${i}`, ...t });
  await request(h.app)
    .post(`/api/v1/organizations/${org.id}/events/${event.id}/publish`)
    .set(bearer(owner))
    .send({})
    .expect(200);
  return event;
}

const days = (n: number) => {
  const start = new Date(Date.now() + n * 86_400_000);
  start.setUTCHours(14, 0, 0, 0);
  return {
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 3 * 3_600_000).toISOString(),
  };
};

describe('public search', () => {
  beforeEach(async () => {
    await publish(
      {
        title: 'Jazz under the stars',
        tags: ['jazz'],
        categoryId: music,
        subcategoryId: concerts,
        ...days(3),
      },
      [{ price: 99_900 }],
    );
    await publish(
      {
        title: 'Standup Night',
        summary: 'Comedians you love',
        description: 'A night of standup comedy with jazz musicians between sets.',
        categoryId: comedy,
        location: { type: 'offline', city: 'Pune', stateCode: 'MH', countryCode: 'IN' },
        ...days(10),
      },
      [{ price: 0 }],
    );
    await publish(
      {
        title: 'Online Coding Bootcamp',
        summary: 'Learn to code from home',
        description: 'Four hours of hands-on TypeScript exercises with mentors.',
        tags: ['coding'],
        categoryId: comedy,
        location: { type: 'online', onlinePlatform: 'Zoom' },
        ...days(20),
      },
      [{ price: 199_900 }],
    );
  });

  it('searches keywords with the text index, title matches ranking first', async () => {
    const res = await request(h.app).get('/api/v1/events?q=jazz').expect(200);
    expect(list(res).map((e) => e.title)).toEqual(['Jazz under the stars', 'Standup Night']);
  });

  it('filters by category (including subcategories), city, type, price and free', async () => {
    const titles = async (qs: string) =>
      list(await request(h.app).get(`/api/v1/events?${qs}`).expect(200)).map((e) => e.title);
    expect(await titles('category=music')).toEqual(['Jazz under the stars']);
    expect(await titles('category=concerts')).toEqual(['Jazz under the stars']);
    expect(await titles('category=unknown')).toEqual([]);
    expect(await titles('city=pune')).toEqual(['Standup Night']);
    expect(await titles('type=online')).toEqual(['Online Coding Bootcamp']);
    expect(await titles('free=true')).toEqual(['Standup Night']);
    expect(await titles('free=false&maxPrice=100000')).toEqual(['Jazz under the stars']);
    expect(await titles('minPrice=100000')).toEqual(['Online Coding Bootcamp']);
    expect(await titles(`organizer=${org.slug}&type=offline`)).toEqual([
      'Jazz under the stars',
      'Standup Night',
    ]);
  });

  it('filters by date range', async () => {
    const from = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const to = new Date(Date.now() + 15 * 86_400_000).toISOString().slice(0, 10);
    const res = await request(h.app).get(`/api/v1/events?from=${from}&to=${to}`).expect(200);
    expect(list(res).map((e) => e.title)).toEqual(['Standup Night']);
  });

  it('sorts consistently and paginates', async () => {
    const byPrice = await request(h.app).get('/api/v1/events?sort=price_desc').expect(200);
    expect(list(byPrice).map((e) => e.priceFrom)).toEqual([199_900, 99_900, 0]);
    const page2 = await request(h.app)
      .get('/api/v1/events?sort=upcoming&limit=2&page=2')
      .expect(200);
    expect(list(page2).map((e) => e.title)).toEqual(['Online Coding Bootcamp']);
    expect(meta(page2)).toEqual({ page: 2, limit: 2, totalItems: 3, totalPages: 2 });
  });

  it('validates queries and bounds page sizes', async () => {
    expect(code(await request(h.app).get('/api/v1/events?limit=500'))).toBe('VALIDATION_ERROR');
    expect(code(await request(h.app).get('/api/v1/events?sort=random'))).toBe('VALIDATION_ERROR');
    expect(code(await request(h.app).get('/api/v1/events?minPrice=10&maxPrice=1'))).toBe(
      'VALIDATION_ERROR',
    );
  });

  it('never returns drafts, unlisted, cancelled or suspended-organizer events', async () => {
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events`)
      .set(bearer(owner))
      .send({ title: 'Jazz draft' })
      .expect(201);
    await publish({ title: 'Unlisted jazz', visibility: 'unlisted' });
    const cancelled = await publish({ title: 'Cancelled jazz' });
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events/${cancelled.id}/cancel`)
      .set(bearer(owner))
      .send({ reason: 'Venue unavailable on that date' })
      .expect(200);
    expect(
      list(await request(h.app).get('/api/v1/events?q=jazz').expect(200)).map((e) => e.title),
    ).toEqual(['Jazz under the stars', 'Standup Night']);

    await OrganizationModel.updateOne({ _id: org.id }, { $set: { status: 'suspended' } });
    expect(list(await request(h.app).get('/api/v1/events').expect(200))).toEqual([]);
  });
});

describe('event page', () => {
  it('shows full public details and on-sale tickets only', async () => {
    const event = await publish(
      { title: 'Jazz Detail', tags: ['jazz'], policies: { ageLimit: 18 } },
      [
        { name: 'GA', price: 49_900 },
        { name: 'Secret', price: 100, visibility: 'hidden' },
      ],
    );
    const res = await request(h.app).get(`/api/v1/events/${event.slug}`).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const detail = (res.body as { data: PublicEventDetail }).data;
    expect(detail).toMatchObject({
      title: 'Jazz Detail',
      status: 'published',
      ended: false,
      policies: { ageLimit: 18 },
      location: { venueName: 'Lamakaan', city: 'Hyderabad', postalCode: '500034' },
      organizer: { name: org.name, slug: org.slug },
      available: true,
    });
    expect(detail.tickets.map((t) => [t.name, t.saleState, t.price])).toEqual([
      ['GA', 'on_sale', 49_900],
    ]);
    expect(detail.tickets[0]).not.toHaveProperty('soldQuantity');
    expect(detail).not.toHaveProperty('stats');
  });

  it('keeps cancelled events reachable (no sales) and hides drafts', async () => {
    const event = await publish({ title: 'Will be cancelled' });
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events/${event.id}/cancel`)
      .set(bearer(owner))
      .send({ reason: 'Artist unwell, show cannot go on' })
      .expect(200);
    const detail = (
      (await request(h.app).get(`/api/v1/events/${event.slug}`).expect(200)).body as {
        data: PublicEventDetail;
      }
    ).data;
    expect(detail).toMatchObject({
      status: 'cancelled',
      cancellationReason: 'Artist unwell, show cannot go on',
      available: false,
    });
    expect(detail.tickets.every((t) => t.saleState === 'event_unavailable')).toBe(true);

    const draft = (
      (
        await request(h.app)
          .post(`/api/v1/organizations/${org.id}/events`)
          .set(bearer(owner))
          .send({ title: 'Hidden Draft' })
      ).body as {
        data: OrganizerEvent;
      }
    ).data;
    expect(code(await request(h.app).get(`/api/v1/events/${draft.slug}`))).toBe('EVENT_NOT_FOUND');
  });
});

describe('organizer profile', () => {
  it('shows public organization info and upcoming events only', async () => {
    await publish({ title: 'Upcoming One' });
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events`)
      .set(bearer(owner))
      .send({ title: 'Draft One' });
    const res = await request(h.app).get(`/api/v1/organizers/${org.slug}`).expect(200);
    const profile = (res.body as { data: OrganizerProfile }).data;
    expect(profile.organization).toMatchObject({ name: org.name, slug: org.slug, verified: false });
    expect(profile.organization).not.toHaveProperty('contactEmail');
    expect(profile.organization).not.toHaveProperty('membership');
    expect(profile.upcomingEvents.map((e) => e.title)).toEqual(['Upcoming One']);
    expect(profile.upcomingCount).toBe(1);
  });

  it('is not found for private or suspended organizations', async () => {
    await OrganizationModel.updateOne(
      { _id: org.id },
      { $set: { 'settings.visibility': 'private' } },
    );
    expect(code(await request(h.app).get(`/api/v1/organizers/${org.slug}`))).toBe(
      'ORGANIZER_NOT_FOUND',
    );
  });
});
