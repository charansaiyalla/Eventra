import type {
  ApiErrorResponse,
  Organization,
  OrganizerEvent,
  ReservationGroup,
  TicketType,
} from '@eventra/shared';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { runInTransaction } from '../../src/infrastructure/database/transaction.js';
import { EventModel } from '../../src/modules/events/event.model.js';
import {
  CustomerQuotaModel,
  ReservationModel,
} from '../../src/modules/reservations/reservation.model.js';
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
import { createOrganization } from './helpers/org-harness.js';

useTestDatabase('reservations');

let h: AuthHarness;
let owner: SignedIn;
let org: Organization;
let event: OrganizerEvent;
let customers: SignedIn[];

const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const group = (res: request.Response) => (res.body as { data: ReservationGroup }).data;

async function publishedEventWith(tickets: Record<string, unknown>[]): Promise<TicketType[]> {
  const created: TicketType[] = [];
  for (const [i, body] of tickets.entries())
    created.push(await addTicketType(h, owner, org.id, event.id, { name: `T${i}`, ...body }));
  await request(h.app)
    .post(`/api/v1/organizations/${org.id}/events/${event.id}/publish`)
    .set(bearer(owner))
    .send({})
    .expect(200);
  return created;
}

const reserve = (
  user: SignedIn,
  items: { ticketTypeId: string; quantity: number }[],
  key?: string,
) => {
  const req = request(h.app).post('/api/v1/reservations').set(bearer(user)).send({ items });
  return key ? req.set('Idempotency-Key', key) : req;
};

async function inventory(ticketId: string) {
  const t = (await TicketTypeModel.findById(ticketId).lean())!;
  expect(t.availableQuantity).toBeGreaterThanOrEqual(0);
  expect(t.reservedQuantity).toBeGreaterThanOrEqual(0);
  expect(t.soldQuantity).toBeGreaterThanOrEqual(0);
  expect(t.availableQuantity + t.reservedQuantity + t.soldQuantity).toBe(t.capacity);
  return { available: t.availableQuantity, reserved: t.reservedQuantity, sold: t.soldQuantity };
}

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
  customers = [];
  for (let i = 0; i < 12; i += 1)
    customers.push(await signUpAndLogin(h, `c${i}@example.com`, { name: `Customer ${i}` }));
});

describe('atomic reservation', () => {
  it('lets exactly one of many customers win the final ticket', async () => {
    const [ticket] = await publishedEventWith([{ capacity: 1, price: 49_900 }]);
    const results = await Promise.all(
      customers.map((c) => reserve(c, [{ ticketTypeId: ticket!.id, quantity: 1 }])),
    );
    const winners = results.filter((r) => r.status === 201);
    expect(winners).toHaveLength(1);
    for (const loser of results.filter((r) => r.status !== 201)) {
      expect(loser.status).toBe(409);
      expect(['SOLD_OUT']).toContain(code(loser));
    }
    expect(await inventory(ticket!.id)).toEqual({ available: 0, reserved: 1, sold: 0 });
    expect(await ReservationModel.countDocuments()).toBe(1);
    // Sold out is reflected in discovery.
    expect((await EventModel.findById(event.id).lean())!.pricing.available).toBe(false);
  });

  it('never oversells under many simultaneous multi-ticket reservations', async () => {
    const [ticket] = await publishedEventWith([{ capacity: 10, price: 10_000, maxPerOrder: 5 }]);
    const results = await Promise.all(
      customers.map((c, i) => reserve(c, [{ ticketTypeId: ticket!.id, quantity: (i % 3) + 1 }])),
    );
    const reserved = results
      .filter((r) => r.status === 201)
      .reduce((sum, r) => sum + group(r).items[0]!.quantity, 0);
    expect(reserved).toBeLessThanOrEqual(10);
    const inv = await inventory(ticket!.id);
    expect(inv.reserved).toBe(reserved);
    const stored = await ReservationModel.aggregate<{ q: number }>([
      { $group: { _id: null, q: { $sum: '$quantity' } } },
    ]);
    expect(stored[0]?.q ?? 0).toBe(reserved);
  });

  it('snapshots prices, totals and an expiry, and is all-or-nothing across ticket types', async () => {
    const [ga, vip] = await publishedEventWith([
      { capacity: 50, price: 49_900 },
      { capacity: 1, price: 199_900 },
    ]);
    const ok = await reserve(customers[0]!, [
      { ticketTypeId: ga!.id, quantity: 2 },
      { ticketTypeId: vip!.id, quantity: 1 },
    ]).expect(201);
    const g = group(ok);
    expect(g).toMatchObject({
      status: 'active',
      totalAmount: 2 * 49_900 + 199_900,
      currency: 'INR',
    });
    expect(new Date(g.expiresAt).getTime() - new Date(g.serverTime).getTime()).toBeGreaterThan(
      9 * 60_000,
    );
    expect(g.items.map((i) => [i.ticketName, i.quantity, i.unitPrice])).toEqual([
      ['T0', 2, 49_900],
      ['T1', 1, 199_900],
    ]);

    // VIP is now sold out: a second mixed order must not keep its GA tickets either.
    const failed = await reserve(customers[1]!, [
      { ticketTypeId: ga!.id, quantity: 3 },
      { ticketTypeId: vip!.id, quantity: 1 },
    ]);
    expect(code(failed)).toBe('SOLD_OUT');
    expect(await inventory(ga!.id)).toEqual({ available: 48, reserved: 2, sold: 0 });

    // A later price change doesn't touch the hold.
    await TicketTypeModel.updateOne({ _id: ga!.id }, { $set: { price: 1 } });
    const again = await request(h.app)
      .get(`/api/v1/reservations/${g.groupId}`)
      .set(bearer(customers[0]!))
      .expect(200);
    expect(group(again).items[0]!.unitPrice).toBe(49_900);
  });

  it('rolls inventory back when creating the reservation fails', async () => {
    const [ticket] = await publishedEventWith([{ capacity: 5 }]);
    const spy = vi
      .spyOn(ReservationModel, 'create')
      .mockRejectedValueOnce(new Error('simulated database failure'));
    const res = await reserve(customers[0]!, [{ ticketTypeId: ticket!.id, quantity: 2 }]);
    expect(res.status).toBe(500);
    spy.mockRestore();
    expect(await inventory(ticket!.id)).toEqual({ available: 5, reserved: 0, sold: 0 });
    expect((await CustomerQuotaModel.findOne({ ticketTypeId: ticket!.id }).lean())?.held ?? 0).toBe(
      0,
    );
  });

  it('enforces sales rules: window, quantity limits and per-customer limit', async () => {
    const [ticket] = await publishedEventWith([
      { capacity: 100, minPerOrder: 2, maxPerOrder: 4, perCustomerLimit: 5 },
    ]);
    expect(code(await reserve(customers[0]!, [{ ticketTypeId: ticket!.id, quantity: 1 }]))).toBe(
      'INVALID_QUANTITY',
    );
    expect(code(await reserve(customers[0]!, [{ ticketTypeId: ticket!.id, quantity: 5 }]))).toBe(
      'INVALID_QUANTITY',
    );

    const first = await reserve(customers[0]!, [{ ticketTypeId: ticket!.id, quantity: 4 }]).expect(
      201,
    );
    // Second checkout for the same event while one is active: refused.
    const second = await reserve(customers[0]!, [{ ticketTypeId: ticket!.id, quantity: 2 }]);
    expect(code(second)).toBe('ACTIVE_RESERVATION_EXISTS');
    expect((second.body as ApiErrorResponse).error.details).toEqual({
      groupId: group(first).groupId,
    });

    // Even after cancelling, held + new must respect the per-customer limit once confirmed.
    await CustomerQuotaModel.updateOne({ ticketTypeId: ticket!.id }, { $set: { held: 4 } });
    await request(h.app)
      .post(`/api/v1/reservations/${group(first).groupId}/cancel`)
      .set(bearer(customers[0]!))
      .expect(200);
    await CustomerQuotaModel.updateOne({ ticketTypeId: ticket!.id }, { $set: { held: 4 } }); // as if 4 were bought
    expect(code(await reserve(customers[0]!, [{ ticketTypeId: ticket!.id, quantity: 2 }]))).toBe(
      'PER_CUSTOMER_LIMIT',
    );

    await TicketTypeModel.updateOne(
      { _id: ticket!.id },
      { $set: { salesEndAt: new Date(Date.now() - 1000) } },
    );
    expect(code(await reserve(customers[1]!, [{ ticketTypeId: ticket!.id, quantity: 2 }]))).toBe(
      'SALES_ENDED',
    );
  });

  it('refuses unpublished or cancelled events', async () => {
    const draftTicket = await addTicketType(h, owner, org.id, event.id);
    expect(
      code(await reserve(customers[0]!, [{ ticketTypeId: draftTicket.id, quantity: 1 }])),
    ).toBe('EVENT_NOT_ON_SALE');
  });

  it('returns the original reservation for a retried request with the same Idempotency-Key', async () => {
    const [ticket] = await publishedEventWith([{ capacity: 10 }]);
    const a = await reserve(
      customers[0]!,
      [{ ticketTypeId: ticket!.id, quantity: 2 }],
      'retry-key-123',
    ).expect(201);
    const b = await reserve(
      customers[0]!,
      [{ ticketTypeId: ticket!.id, quantity: 2 }],
      'retry-key-123',
    ).expect(201);
    expect(group(b).groupId).toBe(group(a).groupId);
    expect(await inventory(ticket!.id)).toEqual({ available: 8, reserved: 2, sold: 0 });
  });

  it('keeps reservations private to their owner', async () => {
    const [ticket] = await publishedEventWith([{ capacity: 10 }]);
    const g = group(
      await reserve(customers[0]!, [{ ticketTypeId: ticket!.id, quantity: 1 }]).expect(201),
    );
    await request(h.app)
      .get(`/api/v1/reservations/${g.groupId}`)
      .set(bearer(customers[1]!))
      .expect(404);
    await request(h.app)
      .post(`/api/v1/reservations/${g.groupId}/cancel`)
      .set(bearer(customers[1]!))
      .expect(404);
    expect(await inventory(ticket!.id)).toEqual({ available: 9, reserved: 1, sold: 0 });
  });
});

describe('expiry and release', () => {
  async function heldGroup(quantity = 2): Promise<{ ticket: TicketType; g: ReservationGroup }> {
    const [ticket] = await publishedEventWith([{ capacity: 10 }]);
    const g = group(
      await reserve(customers[0]!, [{ ticketTypeId: ticket!.id, quantity }]).expect(201),
    );
    return { ticket: ticket!, g };
  }
  const later = () => new Date(Date.now() + 11 * 60_000);

  it('expires due holds and releases inventory exactly once under duplicate jobs', async () => {
    const { ticket, g } = await heldGroup(3);
    // Not due yet: a job firing early changes nothing.
    expect(await h.services.reservations.expireGroup(g.groupId)).toEqual({ expired: 0 });

    const results = await Promise.all(
      Array.from({ length: 6 }, () => h.services.reservations.expireGroup(g.groupId, later())),
    );
    expect(results.reduce((sum, r) => sum + r.expired, 0)).toBe(1);
    expect(await inventory(ticket.id)).toEqual({ available: 10, reserved: 0, sold: 0 });
    const stored = await ReservationModel.findOne({ groupId: g.groupId }).lean();
    expect(stored).toMatchObject({ status: 'expired' });
    expect(stored!.releasedAt).not.toBeNull();
    expect((await CustomerQuotaModel.findOne({ ticketTypeId: ticket.id }).lean())!.held).toBe(0);
  });

  it('recovers missed jobs with the sweep (e.g. after a worker restart)', async () => {
    const { ticket, g } = await heldGroup();
    // No job ever ran (Redis down / worker crashed). The sweep is the recovery path.
    expect(await h.services.reservations.sweepExpired(later())).toBe(1);
    expect(await h.services.reservations.sweepExpired(later())).toBe(0);
    expect(await inventory(ticket.id)).toEqual({ available: 10, reserved: 0, sold: 0 });
    // A late job for the same group is a no-op.
    expect(await h.services.reservations.expireGroup(g.groupId, later())).toEqual({ expired: 0 });
  });

  it('expires overdue holds when the customer looks at them', async () => {
    const { g } = await heldGroup();
    await ReservationModel.updateMany(
      { groupId: g.groupId },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    const res = await request(h.app)
      .get(`/api/v1/reservations/${g.groupId}`)
      .set(bearer(customers[0]!))
      .expect(200);
    expect(group(res).status).toBe('expired');
  });

  it('cancellation followed by an expiry job releases only once', async () => {
    const { ticket, g } = await heldGroup(4);
    const cancelled = await request(h.app)
      .post(`/api/v1/reservations/${g.groupId}/cancel`)
      .set(bearer(customers[0]!))
      .expect(200);
    expect(group(cancelled).status).toBe('cancelled');
    expect(await h.services.reservations.expireGroup(g.groupId, later())).toEqual({ expired: 0 });
    await request(h.app)
      .post(`/api/v1/reservations/${g.groupId}/cancel`)
      .set(bearer(customers[0]!))
      .expect(200);
    expect(await inventory(ticket.id)).toEqual({ available: 10, reserved: 0, sold: 0 });
  });

  it('confirmation followed by an expiry job keeps the tickets sold', async () => {
    const { ticket, g } = await heldGroup(2);
    const confirmed = await runInTransaction((session) =>
      h.services.reservations.confirmGroupInSession(
        session,
        new Types.ObjectId(g.groupId),
        new Types.ObjectId(),
      ),
    );
    expect(confirmed).toBe(true);
    expect(await h.services.reservations.expireGroup(g.groupId, later())).toEqual({ expired: 0 });
    expect(await h.services.reservations.sweepExpired(later())).toBe(0);
    expect(await inventory(ticket.id)).toEqual({ available: 8, reserved: 0, sold: 2 });
    expect((await EventModel.findById(event.id).lean())!.stats).toMatchObject({
      ticketsSold: 2,
      popularity: 6,
    });
  });

  it('releases every active hold when the event is cancelled, and blocks new ones', async () => {
    const [ticket] = await publishedEventWith([{ capacity: 20 }]);
    for (const c of customers.slice(0, 3))
      await reserve(c, [{ ticketTypeId: ticket!.id, quantity: 2 }]).expect(201);
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events/${event.id}/cancel`)
      .set(bearer(owner))
      .send({ reason: 'Venue flooded after heavy rain' })
      .expect(200);
    expect(await inventory(ticket!.id)).toEqual({ available: 20, reserved: 0, sold: 0 });
    expect(
      await ReservationModel.countDocuments({
        status: 'cancelled',
        cancelReason: 'event_cancelled',
      }),
    ).toBe(3);
    expect(code(await reserve(customers[5]!, [{ ticketTypeId: ticket!.id, quantity: 1 }]))).toBe(
      'EVENT_NOT_ON_SALE',
    );
  });

  it('reconciliation cancels holds left on events that are no longer on sale', async () => {
    const [ticket] = await publishedEventWith([{ capacity: 10 }]);
    await reserve(customers[0]!, [{ ticketTypeId: ticket!.id, quantity: 2 }]).expect(201);
    // Simulate a crash right after the status flip, before handlers ran.
    await EventModel.updateOne({ _id: event.id }, { $set: { status: 'cancelled' } });
    expect(await h.services.reservations.reconcile()).toBe(1);
    expect(await inventory(ticket!.id)).toEqual({ available: 10, reserved: 0, sold: 0 });
  });

  it('never drives inventory negative even with corrupted state', async () => {
    const { ticket, g } = await heldGroup(2);
    // Corrupt: someone zeroed reserved. Releasing must abort rather than go negative.
    await TicketTypeModel.updateOne(
      { _id: ticket.id },
      { $set: { reservedQuantity: 0, availableQuantity: 10 } },
    );
    await expect(h.services.reservations.expireGroup(g.groupId, later())).rejects.toThrow();
    const stored = await ReservationModel.findOne({ groupId: g.groupId }).lean();
    expect(stored!.status).toBe('active'); // the aborted transaction changed nothing
    const t = (await TicketTypeModel.findById(ticket.id).lean())!;
    expect(t.reservedQuantity).toBe(0);
    expect(mongoose.connection.readyState).toBe(1);
  });
});
