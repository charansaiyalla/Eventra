import type {
  ApiErrorResponse,
  Organization,
  OrganizerEvent,
  PublishReadiness,
  TicketType,
} from '@eventra/shared';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { EventModel } from '../../src/modules/events/event.model.js';
import { TicketTypeModel } from '../../src/modules/tickets/ticket-type.model.js';

import {
  bearer,
  createAuthHarness,
  signUpAndLogin,
  type AuthHarness,
  type SignedIn,
} from './helpers/auth-harness.js';
import { useTestDatabase } from './helpers/db.js';
import { addTicketType, completeEventBody, createCategory } from './helpers/event-harness.js';
import { addMember, createOrganization } from './helpers/org-harness.js';

useTestDatabase('tickets');

let h: AuthHarness;
let owner: SignedIn;
let org: Organization;
let event: OrganizerEvent;

beforeEach(async () => {
  h = createAuthHarness();
  owner = await signUpAndLogin(h, 'owner@example.com', { name: 'Olivia Owner' });
  org = await createOrganization(h, owner);
  const categoryId = (await createCategory(h, 'Music')).id;
  event = (
    (
      await request(h.app)
        .post(`/api/v1/organizations/${org.id}/events`)
        .set(bearer(owner))
        .send(completeEventBody(categoryId))
        .expect(201)
    ).body as { data: OrganizerEvent }
  ).data;
});

const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const data = <T>(res: request.Response) => (res.body as { data: T }).data;
const url = (path = '') => `/api/v1/organizations/${org.id}/events/${event.id}/tickets${path}`;

/** What a reservation does (Module 16): move inventory atomically, never below zero. */
async function reserve(ticketId: string, quantity: number): Promise<boolean> {
  const result = await TicketTypeModel.updateOne(
    { _id: new Types.ObjectId(ticketId), status: 'active', availableQuantity: { $gte: quantity } },
    { $inc: { availableQuantity: -quantity, reservedQuantity: quantity } },
  );
  return result.modifiedCount === 1;
}

async function assertInvariant(ticketId: string) {
  const t = await TicketTypeModel.findById(ticketId).lean();
  expect(t!.availableQuantity).toBeGreaterThanOrEqual(0);
  expect(t!.reservedQuantity).toBeGreaterThanOrEqual(0);
  expect(t!.soldQuantity).toBeGreaterThanOrEqual(0);
  expect(t!.availableQuantity + t!.reservedQuantity + t!.soldQuantity).toBe(t!.capacity);
  return t!;
}

describe('ticket configuration', () => {
  it('creates ticket types with full inventory and integer-paise prices', async () => {
    const ticket = await addTicketType(h, owner, org.id, event.id, {
      name: 'Early bird',
      price: 29_950,
      capacity: 50,
      kind: 'early_bird',
    });
    expect(ticket).toMatchObject({
      price: 29_950,
      currency: 'INR',
      capacity: 50,
      availableQuantity: 50,
      reservedQuantity: 0,
      soldQuantity: 0,
      status: 'active',
      saleState: 'event_unavailable', // the event is still a draft
    });
    const free = await addTicketType(h, owner, org.id, event.id, { name: 'Free entry', price: 0 });
    expect(free.price).toBe(0);
  });

  it('rejects fractional, tiny and oversized prices and bad limits', async () => {
    for (const body of [
      { price: 499.5 },
      { price: 50 },
      { price: -100 },
      { price: 100_000_001 },
      { capacity: 0 },
      { minPerOrder: 5, maxPerOrder: 2 },
      { perCustomerLimit: 1, minPerOrder: 2 },
    ]) {
      const res = await request(h.app)
        .post(url())
        .set(bearer(owner))
        .send({ name: `T${JSON.stringify(body)}`, price: 10_000, capacity: 10, ...body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it('keeps ticket sales inside the event and names unique per event', async () => {
    await addTicketType(h, owner, org.id, event.id);
    const dup = await request(h.app)
      .post(url())
      .set(bearer(owner))
      .send({ name: 'general ADMISSION', price: 100, capacity: 1 });
    expect(code(dup)).toBe('TICKET_NAME_TAKEN');

    const late = new Date(new Date(event.endsAt!).getTime() + 3_600_000).toISOString();
    const res = await request(h.app)
      .post(url())
      .set(bearer(owner))
      .send({ name: 'Late', price: 100, capacity: 1, salesEndAt: late });
    expect(res.status).toBe(400);
  });

  it('is required to publish and drives the event pricing summary', async () => {
    const readiness = await request(h.app)
      .get(`/api/v1/organizations/${org.id}/events/${event.id}/readiness`)
      .set(bearer(owner));
    expect(data<PublishReadiness>(readiness).issues.map((i) => i.field)).toContain('tickets');

    await addTicketType(h, owner, org.id, event.id, { name: 'GA', price: 49_900 });
    await addTicketType(h, owner, org.id, event.id, { name: 'VIP', price: 199_900 });
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events/${event.id}/publish`)
      .set(bearer(owner))
      .send({})
      .expect(200);
    await addTicketType(h, owner, org.id, event.id, {
      name: 'Hidden',
      price: 100,
      visibility: 'hidden',
    });

    const stored = await EventModel.findById(event.id).lean();
    expect(stored!.pricing).toMatchObject({ minPrice: 49_900, maxPrice: 199_900, available: true });
    const list = data<TicketType[]>(await request(h.app).get(url()).set(bearer(owner)).expect(200));
    expect(list.map((t) => [t.name, t.saleState])).toEqual([
      ['GA', 'on_sale'],
      ['VIP', 'on_sale'],
      ['Hidden', 'inactive'],
    ]);
  });
});

describe('inventory invariants', () => {
  it('never lets capacity drop below reserved + sold', async () => {
    const ticket = await addTicketType(h, owner, org.id, event.id, { capacity: 10 });
    expect(await reserve(ticket.id, 6)).toBe(true);
    await TicketTypeModel.updateOne(
      { _id: ticket.id },
      { $inc: { reservedQuantity: -2, soldQuantity: 2 } },
    );

    const res = await request(h.app)
      .patch(url(`/${ticket.id}`))
      .set(bearer(owner))
      .send({ capacity: 5 });
    expect(res.status).toBe(409);
    expect(code(res)).toBe('CAPACITY_BELOW_COMMITTED');

    const ok = await request(h.app)
      .patch(url(`/${ticket.id}`))
      .set(bearer(owner))
      .send({ capacity: 6 })
      .expect(200);
    expect(data<TicketType>(ok)).toMatchObject({
      capacity: 6,
      availableQuantity: 0,
      reservedQuantity: 4,
      soldQuantity: 2,
    });
    await assertInvariant(ticket.id);

    const grow = await request(h.app)
      .patch(url(`/${ticket.id}`))
      .set(bearer(owner))
      .send({ capacity: 20 })
      .expect(200);
    expect(data<TicketType>(grow).availableQuantity).toBe(14);
    await assertInvariant(ticket.id);
  });

  it('stays consistent under concurrent reservations and capacity changes', async () => {
    const ticket = await addTicketType(h, owner, org.id, event.id, { capacity: 10 });
    const attempts = await Promise.all([
      ...Array.from({ length: 25 }, () => reserve(ticket.id, 1)),
      request(h.app)
        .patch(url(`/${ticket.id}`))
        .set(bearer(owner))
        .send({ capacity: 12 }),
      request(h.app)
        .patch(url(`/${ticket.id}`))
        .set(bearer(owner))
        .send({ capacity: 8 }),
    ]);
    const reservations = attempts.slice(0, 25).filter((ok) => ok === true).length;
    const t = await assertInvariant(ticket.id);
    expect(t.reservedQuantity).toBe(reservations);
    expect(reservations).toBeLessThanOrEqual(12);
    expect(t.availableQuantity).toBeGreaterThanOrEqual(0);
  });

  it('detects concurrent edits with expectedVersion', async () => {
    const ticket = await addTicketType(h, owner, org.id, event.id);
    await request(h.app)
      .patch(url(`/${ticket.id}`))
      .set(bearer(owner))
      .send({ price: 59_900, expectedVersion: 0 })
      .expect(200);
    const stale = await request(h.app)
      .patch(url(`/${ticket.id}`))
      .set(bearer(owner))
      .send({ price: 69_900, expectedVersion: 0 });
    expect(code(stale)).toBe('TICKET_CHANGED');
  });
});

describe('deletion and deactivation', () => {
  it('deletes untouched ticket types but keeps sold ones (deactivate instead)', async () => {
    const keep = await addTicketType(h, owner, org.id, event.id, { name: 'Keep' });
    const sold = await addTicketType(h, owner, org.id, event.id, { name: 'Sold' });
    const spare = await addTicketType(h, owner, org.id, event.id, { name: 'Spare' });
    await reserve(sold.id, 1);

    const inUse = await request(h.app)
      .delete(url(`/${sold.id}`))
      .set(bearer(owner));
    expect(code(inUse)).toBe('TICKET_TYPE_IN_USE');
    await request(h.app)
      .post(url(`/${sold.id}/status`))
      .set(bearer(owner))
      .send({ status: 'inactive' })
      .expect(200);
    await request(h.app)
      .delete(url(`/${spare.id}`))
      .set(bearer(owner))
      .expect(200);

    // Published event: the last active ticket type can't be removed or deactivated.
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events/${event.id}/publish`)
      .set(bearer(owner))
      .send({})
      .expect(200);
    const last = await request(h.app)
      .post(url(`/${keep.id}/status`))
      .set(bearer(owner))
      .send({ status: 'inactive' });
    expect(code(last)).toBe('LAST_ACTIVE_TICKET');
    expect(
      code(
        await request(h.app)
          .delete(url(`/${keep.id}`))
          .set(bearer(owner)),
      ),
    ).toBe('LAST_ACTIVE_TICKET');

    // And the event can no longer be unpublished.
    const unpublish = await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events/${event.id}/unpublish`)
      .set(bearer(owner));
    expect(code(unpublish)).toBe('EVENT_HAS_SALES');
  });

  it('reorders ticket types', async () => {
    const a = await addTicketType(h, owner, org.id, event.id, { name: 'A' });
    const b = await addTicketType(h, owner, org.id, event.id, { name: 'B' });
    const res = await request(h.app)
      .put(url('/order'))
      .set(bearer(owner))
      .send({ ids: [b.id, a.id] })
      .expect(200);
    expect(data<TicketType[]>(res).map((t) => t.name)).toEqual(['B', 'A']);
  });
});

describe('access control', () => {
  it('applies ticket permissions and tenant isolation', async () => {
    const ticket = await addTicketType(h, owner, org.id, event.id);
    const finance = await signUpAndLogin(h, 'finance@example.com', { name: 'Fin Manager' });
    await addMember(org.id, finance, 'finance_manager');
    await request(h.app).get(url()).set(bearer(finance)).expect(200);
    await request(h.app)
      .patch(url(`/${ticket.id}`))
      .set(bearer(finance))
      .send({ price: 1_000 })
      .expect(403);

    const stranger = await signUpAndLogin(h, 'stranger@example.com', { name: 'Sam Stranger' });
    const theirs = await createOrganization(h, stranger, {
      name: 'Other Org',
      contactEmail: 'o@x.example',
    });
    await request(h.app)
      .patch(`/api/v1/organizations/${theirs.id}/events/${event.id}/tickets/${ticket.id}`)
      .set(bearer(stranger))
      .send({ price: 100 })
      .expect(404);
  });

  it('freezes tickets of cancelled events', async () => {
    const ticket = await addTicketType(h, owner, org.id, event.id);
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events/${event.id}/publish`)
      .set(bearer(owner))
      .send({})
      .expect(200);
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events/${event.id}/cancel`)
      .set(bearer(owner))
      .send({ reason: 'Weather warning issued for the city' })
      .expect(200);
    const res = await request(h.app)
      .patch(url(`/${ticket.id}`))
      .set(bearer(owner))
      .send({ price: 100 });
    expect(code(res)).toBe('EVENT_READ_ONLY');
    expect((await EventModel.findById(event.id).lean())!.pricing.available).toBe(false);
  });
});
