import type {
  ApiErrorResponse,
  MarketplaceHome,
  Organization,
  OrganizerEvent,
  PublicEventSummary,
} from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { EventModel } from '../../src/modules/events/event.model.js';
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

useTestDatabase('marketplace');

let h: AuthHarness;
let owner: SignedIn;
let admin: SignedIn;
let org: Organization;
let categoryId: string;

beforeEach(async () => {
  h = createAuthHarness();
  owner = await signUpAndLogin(h, 'owner@example.com', { name: 'Olivia Owner' });
  admin = await signUpAndLogin(h, 'admin@example.com', {
    name: 'Ada Admin',
    platformRole: 'super_admin',
  });
  org = await createOrganization(h, owner);
  categoryId = (await createCategory(h, 'Music')).id;
});

const data = <T>(res: request.Response) => (res.body as { data: T }).data;
const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;

async function publishedEvent(
  overrides: Record<string, unknown> = {},
  actor = owner,
  organization = org,
): Promise<OrganizerEvent> {
  const res = await request(h.app)
    .post(`/api/v1/organizations/${organization.id}/events`)
    .set(bearer(actor))
    .send({ ...completeEventBody(categoryId), ...overrides })
    .expect(201);
  const event = data<OrganizerEvent>(res);
  await addTicketType(h, actor, organization.id, event.id, { price: 49_900 });
  await request(h.app)
    .post(`/api/v1/organizations/${organization.id}/events/${event.id}/publish`)
    .set(bearer(actor))
    .send({})
    .expect(200);
  return event;
}

describe('public visibility', () => {
  it('shows only published, public, upcoming events of active organizations', async () => {
    const visible = await publishedEvent({ title: 'Visible Show' });
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events`)
      .set(bearer(owner))
      .send({ title: 'Secret Draft' })
      .expect(201);
    await publishedEvent({ title: 'Unlisted Show', visibility: 'unlisted' });
    const cancelled = await publishedEvent({ title: 'Cancelled Show' });
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events/${cancelled.id}/cancel`)
      .set(bearer(owner))
      .send({ reason: 'Artist unwell, cannot perform' })
      .expect(200);
    const ended = await publishedEvent({ title: 'Ended Show' });
    await EventModel.collection.updateOne(
      { _id: new (await import('mongoose')).Types.ObjectId(ended.id) },
      {
        $set: {
          startsAt: new Date(Date.now() - 7_200_000),
          endsAt: new Date(Date.now() - 3_600_000),
        },
      },
    );

    const other = await signUpAndLogin(h, 'other@example.com', { name: 'Oscar Other' });
    const suspendedOrg = await createOrganization(h, other, {
      name: 'Suspended Co',
      contactEmail: 's@x.example',
    });
    await publishedEvent({ title: 'Suspended Org Show' }, other, suspendedOrg);
    await OrganizationModel.updateOne({ _id: suspendedOrg.id }, { $set: { status: 'suspended' } });

    const res = await request(h.app).get('/api/v1/marketplace/events/upcoming').expect(200);
    expect(res.headers['cache-control']).toContain('public');
    const titles = data<PublicEventSummary[]>(res).map((e) => e.title);
    expect(titles).toEqual(['Visible Show']);

    const card = data<PublicEventSummary[]>(res)[0]!;
    expect(card).toMatchObject({
      id: visible.id,
      priceFrom: 49_900,
      available: true,
      city: 'Hyderabad',
      category: { name: 'Music', slug: 'music' },
      organizer: { name: org.name, slug: org.slug, verified: false },
    });
    // Nothing internal leaks into public cards.
    for (const key of [
      'description',
      'stats',
      'revision',
      'createdBy',
      'status',
      'organizationId',
      'cancellation',
    ]) {
      expect(card).not.toHaveProperty(key);
    }
  });

  it('hides the organizer profile link of private organizations', async () => {
    await OrganizationModel.updateOne(
      { _id: org.id },
      { $set: { 'settings.visibility': 'private' } },
    );
    await publishedEvent();
    const res = await request(h.app).get('/api/v1/marketplace/events/upcoming').expect(200);
    expect(data<PublicEventSummary[]>(res)[0]!.organizer.slug).toBeNull();
    const home = data<MarketplaceHome>(
      await request(h.app).get('/api/v1/marketplace/home').expect(200),
    );
    expect(home.organizers).toEqual([]);
  });
});

describe('homepage feeds', () => {
  it('builds featured, trending, upcoming, cities and organizers from real data', async () => {
    const a = await publishedEvent({ title: 'A Hyderabad' });
    const b = await publishedEvent({
      title: 'B Pune',
      location: { type: 'offline', city: 'Pune', stateCode: 'MH', countryCode: 'IN' },
    });
    await publishedEvent({
      title: 'C Online',
      location: { type: 'online', onlinePlatform: 'Zoom' },
    });

    await request(h.app)
      .post(`/api/v1/admin/events/${b.id}/feature`)
      .set(bearer(admin))
      .send({ isFeatured: true })
      .expect(200);
    await EventModel.updateOne({ _id: a.id }, { $set: { 'stats.popularity': 30 } });
    await EventModel.updateOne({ _id: b.id }, { $set: { 'stats.popularity': 5 } });

    const home = data<MarketplaceHome>(
      await request(h.app).get('/api/v1/marketplace/home').expect(200),
    );
    expect(home.featured.map((e) => e.title)).toEqual(['B Pune']);
    expect(home.trending.map((e) => e.title)).toEqual(['A Hyderabad', 'B Pune']);
    expect(home.upcoming).toHaveLength(3);
    expect(home.cities.map((c) => [c.city, c.eventCount])).toEqual([
      ['Hyderabad', 1],
      ['Pune', 1],
    ]);
    expect(home.organizers).toEqual([
      expect.objectContaining({ name: org.name, upcomingEvents: 3 }),
    ]);

    const pune = await request(h.app)
      .get('/api/v1/marketplace/events/upcoming?city=pune')
      .expect(200);
    expect(data<PublicEventSummary[]>(pune).map((e) => e.title)).toEqual(['B Pune']);
  });

  it('returns empty feeds for an empty marketplace', async () => {
    const home = data<MarketplaceHome>(
      await request(h.app).get('/api/v1/marketplace/home').expect(200),
    );
    expect(home).toEqual({ featured: [], trending: [], upcoming: [], cities: [], organizers: [] });
  });

  it('bounds limits', async () => {
    await request(h.app).get('/api/v1/marketplace/events/upcoming?limit=1000').expect(400);
  });
});

describe('curation', () => {
  it('lets only platform administrators feature published events', async () => {
    const event = await publishedEvent();
    await request(h.app)
      .post(`/api/v1/admin/events/${event.id}/feature`)
      .set(bearer(owner))
      .send({ isFeatured: true })
      .expect(403);

    const draft = data<OrganizerEvent>(
      await request(h.app)
        .post(`/api/v1/organizations/${org.id}/events`)
        .set(bearer(owner))
        .send({ title: 'Draft' }),
    );
    const res = await request(h.app)
      .post(`/api/v1/admin/events/${draft.id}/feature`)
      .set(bearer(admin))
      .send({ isFeatured: true });
    expect(code(res)).toBe('EVENT_NOT_PUBLISHED');
  });
});

describe('sitemap', () => {
  it('lists static pages, public events and public organizers only, on the client origin', async () => {
    const visible = await publishedEvent({ title: 'Visible Show' });
    const unlisted = await publishedEvent({ title: 'Unlisted Show', visibility: 'unlisted' });
    const draft = data<OrganizerEvent>(
      await request(h.app)
        .post(`/api/v1/organizations/${org.id}/events`)
        .set(bearer(owner))
        .send({ title: 'Secret Draft' })
        .expect(201),
    );
    const res = await request(h.app).get('/api/v1/seo/sitemap.xml').expect(200);
    expect(res.headers['content-type']).toContain('application/xml');
    const xml = res.text;
    expect(xml.startsWith('<?xml')).toBe(true);
    expect(xml).toContain(`<loc>${h.config.clientUrl}/</loc>`);
    expect(xml).toContain(`/events/${visible.slug}</loc>`);
    expect(xml).toContain(`/organizers/${org.slug}</loc>`);
    expect(xml).not.toContain(unlisted.slug);
    expect(xml).not.toContain(draft.slug);

    await OrganizationModel.updateOne({ _id: org.id }, { $set: { status: 'suspended' } });
    const after = (await request(h.app).get('/api/v1/seo/sitemap.xml').expect(200)).text;
    expect(after).not.toContain(visible.slug);
    expect(after).not.toContain(`/organizers/${org.slug}`);
  });
});
