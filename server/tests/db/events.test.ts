import type {
  ApiErrorResponse,
  Organization,
  OrganizerEvent,
  PublishReadiness,
} from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuditLogModel } from '../../src/modules/audit/audit-log.model.js';
import { EventModel } from '../../src/modules/events/event.model.js';
import {
  buildDiscoveryQuery,
  discoveryQuerySchema,
} from '../../src/modules/discovery/discovery.js';

import {
  bearer,
  createAuthHarness,
  signUpAndLogin,
  type AuthHarness,
  type SignedIn,
} from './helpers/auth-harness.js';
import { useTestDatabase } from './helpers/db.js';
import { addMember, createOrganization } from './helpers/org-harness.js';
import { addTicketType, completeEventBody, createCategory } from './helpers/event-harness.js';

useTestDatabase('events');

let h: AuthHarness;
let owner: SignedIn;
let org: Organization;
let categoryId: string;

beforeEach(async () => {
  h = createAuthHarness();
  owner = await signUpAndLogin(h, 'owner@example.com', { name: 'Olivia Owner' });
  org = await createOrganization(h, owner);
  categoryId = (await createCategory(h, 'Music')).id;
});

const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const eventOf = (res: request.Response) => (res.body as { data: OrganizerEvent }).data;
const base = () => `/api/v1/organizations/${org.id}/events`;

async function createDraft(
  actor: SignedIn = owner,
  body: Record<string, unknown> = { title: 'Midnight Jazz' },
) {
  const res = await request(h.app).post(base()).set(bearer(actor)).send(body).expect(201);
  return eventOf(res);
}

async function createComplete(actor: SignedIn = owner) {
  const event = await createDraft(actor, completeEventBody(categoryId));
  await addTicketType(h, owner, org.id, event.id);
  return event;
}

describe('drafts', () => {
  it('creates a draft with just a title and a unique slug', async () => {
    const a = await createDraft();
    const b = await createDraft();
    expect(a).toMatchObject({
      status: 'draft',
      slug: 'midnight-jazz',
      publishedAt: null,
      version: 0,
    });
    expect(b.slug).toBe('midnight-jazz-2');
    expect(await AuditLogModel.countDocuments({ action: 'event.created' })).toBe(2);
  });

  it('saves partial progress and normalizes the location', async () => {
    const draft = await createDraft();
    const res = await request(h.app)
      .patch(`${base()}/${draft.id}`)
      .set(bearer(owner))
      .send({
        summary: 'Live jazz under the stars',
        location: {
          type: 'offline',
          venueName: 'Lamakaan',
          city: 'hyderabad',
          stateCode: 'TG',
          countryCode: 'IN',
        },
        expectedVersion: 0,
      })
      .expect(200);
    expect(eventOf(res)).toMatchObject({
      summary: 'Live jazz under the stars',
      location: { city: 'Hyderabad', cityKey: 'hyderabad', state: 'Telangana' },
      version: 1,
    });
  });

  it('rejects inconsistent schedules, bad time zones and unknown fields', async () => {
    const draft = await createDraft();
    const start = new Date(Date.now() + 7 * 86_400_000);
    const bad = await request(h.app)
      .patch(`${base()}/${draft.id}`)
      .set(bearer(owner))
      .send({
        startsAt: start.toISOString(),
        endsAt: new Date(start.getTime() - 3_600_000).toISOString(),
      });
    expect(code(bad)).toBe('INVALID_SCHEDULE');

    const tz = await request(h.app)
      .patch(`${base()}/${draft.id}`)
      .set(bearer(owner))
      .send({ timezone: 'Mars/Olympus' });
    expect(code(tz)).toBe('VALIDATION_ERROR');
    const extra = await request(h.app)
      .patch(`${base()}/${draft.id}`)
      .set(bearer(owner))
      .send({ status: 'published' });
    expect(code(extra)).toBe('VALIDATION_ERROR');
  });

  it('detects concurrent edits with expectedVersion', async () => {
    const draft = await createDraft();
    await request(h.app)
      .patch(`${base()}/${draft.id}`)
      .set(bearer(owner))
      .send({ summary: 'A', expectedVersion: 0 })
      .expect(200);
    const stale = await request(h.app)
      .patch(`${base()}/${draft.id}`)
      .set(bearer(owner))
      .send({ summary: 'B', expectedVersion: 0 });
    expect(stale.status).toBe(409);
    expect(code(stale)).toBe('EVENT_CHANGED');
  });

  it('only accepts active categories, and subcategories of the chosen category', async () => {
    const other = await createCategory(h, 'Sports');
    const sub = await createCategory(h, 'Cricket', other.id);
    const draft = await createDraft();
    const res = await request(h.app)
      .patch(`${base()}/${draft.id}`)
      .set(bearer(owner))
      .send({ categoryId, subcategoryId: sub.id });
    expect(code(res)).toBe('INVALID_CATEGORY');

    const retired = await createCategory(h, 'Retired');
    await h.services.categories.setActive(owner.user.id, retired.id, false, {
      requestId: 'x',
    } as never);
    const inactive = await request(h.app)
      .patch(`${base()}/${draft.id}`)
      .set(bearer(owner))
      .send({ categoryId: retired.id });
    expect(code(inactive)).toBe('CATEGORY_INACTIVE');
  });

  it('deletes never-published drafts only', async () => {
    const draft = await createDraft();
    await request(h.app).delete(`${base()}/${draft.id}`).set(bearer(owner)).expect(200);
    expect(await EventModel.countDocuments()).toBe(0);

    const event = await createComplete();
    await request(h.app)
      .post(`${base()}/${event.id}/publish`)
      .set(bearer(owner))
      .send({})
      .expect(200);
    await request(h.app).post(`${base()}/${event.id}/unpublish`).set(bearer(owner)).expect(200);
    const res = await request(h.app).delete(`${base()}/${event.id}`).set(bearer(owner));
    expect(code(res)).toBe('EVENT_NOT_DELETABLE');
  });

  it('lists the organization events with status filter and pagination', async () => {
    await createDraft();
    const complete = await createComplete();
    await request(h.app)
      .post(`${base()}/${complete.id}/publish`)
      .set(bearer(owner))
      .send({})
      .expect(200);
    const res = await request(h.app)
      .get(`${base()}?status=published&limit=1`)
      .set(bearer(owner))
      .expect(200);
    const body = res.body as {
      data: { id: string }[];
      meta: { pagination: { totalItems: number } };
    };
    expect(body.data.map((e) => e.id)).toEqual([complete.id]);
    expect(body.meta.pagination.totalItems).toBe(1);
  });

  it('duplicates an event into a new draft without dates', async () => {
    const event = await createComplete();
    const res = await request(h.app)
      .post(`${base()}/${event.id}/duplicate`)
      .set(bearer(owner))
      .expect(201);
    expect(eventOf(res)).toMatchObject({
      title: `Copy of ${event.title}`,
      status: 'draft',
      startsAt: null,
      summary: event.summary,
      category: { id: categoryId },
    });
  });
});

describe('publishing', () => {
  it('refuses to publish incomplete events and explains why', async () => {
    const draft = await createDraft();
    const readiness = await request(h.app)
      .get(`${base()}/${draft.id}/readiness`)
      .set(bearer(owner))
      .expect(200);
    const fields = (readiness.body as { data: PublishReadiness }).data.issues.map((i) => i.field);
    expect(fields).toEqual(
      expect.arrayContaining([
        'summary',
        'description',
        'categoryId',
        'startsAt',
        'endsAt',
        'location',
      ]),
    );

    const res = await request(h.app)
      .post(`${base()}/${draft.id}/publish`)
      .set(bearer(owner))
      .send({});
    expect(res.status).toBe(400);
    expect(code(res)).toBe('EVENT_INCOMPLETE');
  });

  it('publishes complete events and keeps them complete', async () => {
    const event = await createComplete();
    const res = await request(h.app)
      .post(`${base()}/${event.id}/publish`)
      .set(bearer(owner))
      .send({})
      .expect(200);
    expect(eventOf(res)).toMatchObject({ status: 'published' });
    expect(eventOf(res).publishedAt).not.toBeNull();

    const clear = await request(h.app)
      .patch(`${base()}/${event.id}`)
      .set(bearer(owner))
      .send({ summary: '' });
    expect(code(clear)).toBe('EVENT_INCOMPLETE');
    const past = await request(h.app)
      .patch(`${base()}/${event.id}`)
      .set(bearer(owner))
      .send({ startsAt: new Date(Date.now() - 86_400_000).toISOString() });
    expect(code(past)).toBe('INVALID_SCHEDULE');

    // Allowed edit on a published event: audited as a significant change.
    const newStart = new Date(Date.now() + 10 * 86_400_000);
    await request(h.app)
      .patch(`${base()}/${event.id}`)
      .set(bearer(owner))
      .send({
        startsAt: newStart.toISOString(),
        endsAt: new Date(newStart.getTime() + 3 * 3_600_000).toISOString(),
      })
      .expect(200);
    const audit = await AuditLogModel.findOne({ action: 'event.updated' })
      .sort({ createdAt: -1 })
      .lean();
    expect(audit?.metadata).toMatchObject({ significantChanges: ['startsAt', 'endsAt'] });

    // Publishing twice is an invalid transition.
    const again = await request(h.app)
      .post(`${base()}/${event.id}/publish`)
      .set(bearer(owner))
      .send({});
    expect(code(again)).toBe('INVALID_EVENT_TRANSITION');
  });

  it('keeps drafts out of public discovery queries', async () => {
    const draft = await createComplete();
    const published = await createComplete();
    await request(h.app)
      .post(`${base()}/${published.id}/publish`)
      .set(bearer(owner))
      .send({})
      .expect(200);

    const built = buildDiscoveryQuery(discoveryQuerySchema.parse({ city: 'Hyderabad' }), {});
    const found = await EventModel.find(built.filter).sort(built.sort).lean();
    expect(found.map((e) => e._id.toString())).toEqual([published.id]);
    expect(found.map((e) => e._id.toString())).not.toContain(draft.id);

    const text = buildDiscoveryQuery(discoveryQuerySchema.parse({ q: 'jazz' }), {});
    const hits = await EventModel.find(text.filter, text.projection).sort(text.sort).lean();
    expect(hits).toHaveLength(1);

    // The public filter is served by an index, not a collection scan.
    const plan = (await EventModel.find(built.filter)
      .sort(built.sort)
      .explain('queryPlanner')) as unknown as {
      queryPlanner: { winningPlan: unknown };
    };
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).toContain('IXSCAN');
  });
});

describe('cancellation and archival', () => {
  it('cancels a published event with reason, actor and time, then makes it read-only', async () => {
    const event = await createComplete();
    await request(h.app)
      .post(`${base()}/${event.id}/publish`)
      .set(bearer(owner))
      .send({})
      .expect(200);

    const short = await request(h.app)
      .post(`${base()}/${event.id}/cancel`)
      .set(bearer(owner))
      .send({ reason: 'no' });
    expect(code(short)).toBe('VALIDATION_ERROR');

    let handled = 0;
    h.services.events.registerCancellationHandler(() => {
      handled += 1;
      return Promise.resolve();
    });
    const res = await request(h.app)
      .post(`${base()}/${event.id}/cancel`)
      .set(bearer(owner))
      .send({ reason: 'The venue flooded after heavy rain' })
      .expect(200);
    expect(eventOf(res)).toMatchObject({
      status: 'cancelled',
      cancellation: { reason: 'The venue flooded after heavy rain', cancelledBy: owner.user.id },
      pricing: { available: false },
    });
    expect(handled).toBe(1);

    const edit = await request(h.app)
      .patch(`${base()}/${event.id}`)
      .set(bearer(owner))
      .send({ title: 'Back on!' });
    expect(code(edit)).toBe('EVENT_READ_ONLY');
    const republish = await request(h.app)
      .post(`${base()}/${event.id}/publish`)
      .set(bearer(owner))
      .send({});
    expect(code(republish)).toBe('INVALID_EVENT_TRANSITION');

    await request(h.app).post(`${base()}/${event.id}/archive`).set(bearer(owner)).expect(200);
    expect(
      await AuditLogModel.countDocuments({
        action: { $in: ['event.cancelled', 'event.archived'] },
      }),
    ).toBe(2);
  });

  it('does not cancel drafts or archive upcoming published events', async () => {
    const draft = await createDraft();
    const res = await request(h.app)
      .post(`${base()}/${draft.id}/cancel`)
      .set(bearer(owner))
      .send({ reason: 'Changed our plans entirely' });
    expect(code(res)).toBe('INVALID_EVENT_TRANSITION');

    const event = await createComplete();
    await request(h.app)
      .post(`${base()}/${event.id}/publish`)
      .set(bearer(owner))
      .send({})
      .expect(200);
    const archive = await request(h.app).post(`${base()}/${event.id}/archive`).set(bearer(owner));
    expect(code(archive)).toBe('EVENT_NOT_ENDED');

    // Drafts can be archived; archived events stay in the database.
    await request(h.app).post(`${base()}/${draft.id}/archive`).set(bearer(owner)).expect(200);
    expect(await EventModel.countDocuments({ status: 'archived' })).toBe(1);
  });
});

describe('authorization and tenant isolation', () => {
  it('hides other organizations’ events entirely', async () => {
    const event = await createDraft();
    const stranger = await signUpAndLogin(h, 'stranger@example.com', { name: 'Sam Stranger' });
    const theirOrg = await createOrganization(h, stranger, {
      name: 'Other Org',
      contactEmail: 'o@x.example',
    });

    await request(h.app).get(`${base()}/${event.id}`).set(bearer(stranger)).expect(404);
    // Their own organization URL + our event id: not found either (IDOR).
    const idor = await request(h.app)
      .get(`/api/v1/organizations/${theirOrg.id}/events/${event.id}`)
      .set(bearer(stranger));
    expect(idor.status).toBe(404);
    expect(code(idor)).toBe('EVENT_NOT_FOUND');
    await request(h.app)
      .patch(`/api/v1/organizations/${theirOrg.id}/events/${event.id}`)
      .set(bearer(stranger))
      .send({ title: 'Hijacked' })
      .expect(404);
  });

  it('applies role permissions', async () => {
    const staff = await signUpAndLogin(h, 'staff@example.com', { name: 'Check Staff' });
    const manager = await signUpAndLogin(h, 'manager@example.com', { name: 'Eve Manager' });
    const finance = await signUpAndLogin(h, 'finance@example.com', { name: 'Fin Manager' });
    await addMember(org.id, staff, 'checkin_staff');
    await addMember(org.id, manager, 'event_manager');
    await addMember(org.id, finance, 'finance_manager');

    await request(h.app).post(base()).set(bearer(staff)).send({ title: 'Nope' }).expect(403);
    const event = await createComplete(manager);
    await request(h.app).get(`${base()}/${event.id}`).set(bearer(staff)).expect(200);
    await request(h.app)
      .post(`${base()}/${event.id}/publish`)
      .set(bearer(finance))
      .send({})
      .expect(403);
    await request(h.app)
      .post(`${base()}/${event.id}/publish`)
      .set(bearer(manager))
      .send({})
      .expect(200);
    await request(h.app)
      .post(`${base()}/${event.id}/cancel`)
      .set(bearer(finance))
      .send({ reason: 'Finance should not be able to' })
      .expect(403);
  });

  it('prevents deleting a category that events use', async () => {
    await createComplete();
    const admin = await signUpAndLogin(h, 'admin@example.com', {
      name: 'Ada Admin',
      platformRole: 'super_admin',
    });
    const res = await request(h.app)
      .delete(`/api/v1/admin/categories/${categoryId}`)
      .set(bearer(admin));
    expect(code(res)).toBe('CATEGORY_IN_USE');
  });
});
