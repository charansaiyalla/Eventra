import type {
  ApiErrorResponse,
  CustomerDashboard,
  Organization,
  OrganizerEvent,
  PaginationMeta,
  WishlistItem,
} from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { WishlistItemModel } from '../../src/modules/customers/wishlist.model.js';
import { EventModel } from '../../src/modules/events/event.model.js';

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

useTestDatabase('wishlist');

let h: AuthHarness;
let owner: SignedIn;
let alice: SignedIn;
let bob: SignedIn;
let org: Organization;
let categoryId: string;

beforeEach(async () => {
  h = createAuthHarness();
  owner = await signUpAndLogin(h, 'owner@example.com', { name: 'Olivia Owner' });
  alice = await signUpAndLogin(h, 'alice@example.com', { name: 'Alice Customer' });
  bob = await signUpAndLogin(h, 'bob@example.com', { name: 'Bob Customer' });
  org = await createOrganization(h, owner);
  categoryId = (await createCategory(h, 'Music')).id;
});

const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const data = <T>(res: request.Response) => (res.body as { data: T }).data;

async function publishedEvent(title: string, inDays = 7): Promise<OrganizerEvent> {
  const event = data<OrganizerEvent>(
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events`)
      .set(bearer(owner))
      .send({ ...completeEventBody(categoryId, inDays), title })
      .expect(201),
  );
  await addTicketType(h, owner, org.id, event.id);
  await request(h.app)
    .post(`/api/v1/organizations/${org.id}/events/${event.id}/publish`)
    .set(bearer(owner))
    .send({})
    .expect(200);
  return event;
}

const save = (user: SignedIn, eventId: string) =>
  request(h.app).put(`/api/v1/users/me/wishlist/${eventId}`).set(bearer(user));
const unsave = (user: SignedIn, eventId: string) =>
  request(h.app).delete(`/api/v1/users/me/wishlist/${eventId}`).set(bearer(user));
const list = async (user: SignedIn, qs = '') =>
  (await request(h.app).get(`/api/v1/users/me/wishlist${qs}`).set(bearer(user)).expect(200))
    .body as {
    data: WishlistItem[];
    meta: { pagination: PaginationMeta };
  };
const stats = async (eventId: string) => (await EventModel.findById(eventId).lean())!.stats;

describe('wishlist', () => {
  it('adds idempotently, prevents duplicates and keeps popularity exact', async () => {
    const event = await publishedEvent('Jazz Night');
    expect((await save(alice, event.id)).status).toBe(201);
    expect((await save(alice, event.id)).status).toBe(200);
    await Promise.all(Array.from({ length: 5 }, () => save(bob, event.id)));

    expect(await WishlistItemModel.countDocuments({ eventId: event.id })).toBe(2);
    expect(await stats(event.id)).toMatchObject({ wishlistCount: 2, popularity: 2 });

    await unsave(alice, event.id).expect(200);
    await unsave(alice, event.id).expect(200); // idempotent
    expect(await stats(event.id)).toMatchObject({ wishlistCount: 1, popularity: 1 });
  });

  it('only saves published events', async () => {
    const draft = data<OrganizerEvent>(
      await request(h.app)
        .post(`/api/v1/organizations/${org.id}/events`)
        .set(bearer(owner))
        .send({ title: 'Draft' }),
    );
    expect(code(await save(alice, draft.id))).toBe('EVENT_NOT_FOUND');
    expect(code(await save(alice, '64b000000000000000000000'))).toBe('EVENT_NOT_FOUND');
    expect(code(await save(alice, 'not-an-id'))).toBe('VALIDATION_ERROR');
  });

  it('keeps every list private to its owner', async () => {
    const event = await publishedEvent('Private Taste');
    await save(alice, event.id).expect(201);
    expect((await list(bob)).data).toEqual([]);
    // Bob removing "his" copy can't touch Alice's.
    await unsave(bob, event.id).expect(200);
    expect((await list(alice)).data).toHaveLength(1);
    await request(h.app).get('/api/v1/users/me/wishlist').expect(401);

    const status = await request(h.app)
      .get(`/api/v1/users/me/wishlist/status?eventIds=${event.id}`)
      .set(bearer(alice))
      .expect(200);
    expect(data<string[]>(status)).toEqual([event.id]);
    const bobStatus = await request(h.app)
      .get(`/api/v1/users/me/wishlist/status?eventIds=${event.id}`)
      .set(bearer(bob));
    expect(data<string[]>(bobStatus)).toEqual([]);
  });

  it('lists newest first with pagination and explains cancelled / ended events', async () => {
    const a = await publishedEvent('First');
    const b = await publishedEvent('Second');
    const c = await publishedEvent('Third');
    for (const event of [a, b, c]) await save(alice, event.id).expect(201);

    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events/${b.id}/cancel`)
      .set(bearer(owner))
      .send({ reason: 'Venue unavailable on that date' })
      .expect(200);
    await EventModel.collection.updateOne(
      { slug: a.slug },
      {
        $set: {
          startsAt: new Date(Date.now() - 7_200_000),
          endsAt: new Date(Date.now() - 3_600_000),
        },
      },
    );

    const page1 = await list(alice, '?limit=2');
    expect(page1.data.map((i) => [i.title, i.state])).toEqual([
      ['Third', 'upcoming'],
      ['Second', 'cancelled'],
    ]);
    expect(page1.data[0]!.event).toMatchObject({ title: 'Third' });
    expect(page1.data[1]!.event).toBeNull();
    expect(page1.meta.pagination).toMatchObject({ totalItems: 3, totalPages: 2 });
    const page2 = await list(alice, '?limit=2&page=2');
    expect(page2.data.map((i) => [i.title, i.state])).toEqual([['First', 'ended']]);
  });
});

describe('customer dashboard', () => {
  it('shows real wishlist data and empty booking sections', async () => {
    const soon = await publishedEvent('Soon', 2);
    const later = await publishedEvent('Later', 20);
    await save(alice, later.id).expect(201);
    await save(alice, soon.id).expect(201);

    const res = await request(h.app)
      .get('/api/v1/users/me/dashboard')
      .set(bearer(alice))
      .expect(200);
    expect(res.headers['cache-control']).toContain('no-store');
    const dashboard = data<CustomerDashboard>(res);
    expect(dashboard.wishlist.count).toBe(2);
    expect(dashboard.wishlist.upcoming.map((i) => i.title)).toEqual(['Soon', 'Later']);
    expect(dashboard.upcomingBookings).toEqual([]);
    expect(dashboard.recentActivity).toEqual([]);
  });

  it('requires authentication and leaves other /users/me routes intact', async () => {
    await request(h.app).get('/api/v1/users/me/dashboard').expect(401);
    const me = await request(h.app).get('/api/v1/users/me').set(bearer(alice)).expect(200);
    expect(data<{ email: string }>(me).email).toBe('alice@example.com');
  });
});
