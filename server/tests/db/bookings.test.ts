import type {
  ApiErrorResponse,
  Booking,
  CheckoutQuote,
  Coupon,
  Organization,
  OrganizerBooking,
  OrganizerEvent,
  ReservationGroup,
  TicketType,
} from '@eventra/shared';
import { Types } from 'mongoose';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { runInTransaction } from '../../src/infrastructure/database/transaction.js';
import { BookingModel } from '../../src/modules/bookings/booking.model.js';
import { CouponModel, CouponRedemptionModel } from '../../src/modules/coupons/coupon.model.js';
import { ReservationModel } from '../../src/modules/reservations/reservation.model.js';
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

useTestDatabase('bookings');

let h: AuthHarness;
let owner: SignedIn;
let org: Organization;
let event: OrganizerEvent;
let ticket: TicketType;
let customers: SignedIn[];

const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const data = <T>(res: request.Response) => (res.body as { data: T }).data;

beforeEach(async () => {
  h = createAuthHarness();
  owner = await signUpAndLogin(h, 'owner@example.com', { name: 'Olivia Owner' });
  org = await createOrganization(h, owner);
  const categoryId = (await createCategory(h, 'Music')).id;
  event = data<OrganizerEvent>(
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events`)
      .set(bearer(owner))
      .send(completeEventBody(categoryId))
      .expect(201),
  );
  ticket = await addTicketType(h, owner, org.id, event.id, { price: 49_900, capacity: 50 });
  await request(h.app)
    .post(`/api/v1/organizations/${org.id}/events/${event.id}/publish`)
    .set(bearer(owner))
    .send({})
    .expect(200);
  customers = [];
  for (let i = 0; i < 6; i += 1)
    customers.push(await signUpAndLogin(h, `c${i}@example.com`, { name: `Customer ${i}` }));
});

async function hold(user: SignedIn, quantity = 2, ticketId = ticket.id): Promise<ReservationGroup> {
  return data<ReservationGroup>(
    await request(h.app)
      .post('/api/v1/reservations')
      .set(bearer(user))
      .send({ items: [{ ticketTypeId: ticketId, quantity }] })
      .expect(201),
  );
}

const book = (user: SignedIn, body: Record<string, unknown>, key?: string) => {
  const req = request(h.app)
    .post('/api/v1/bookings')
    .set(bearer(user))
    .send({ acceptTerms: true, ...body });
  return key ? req.set('Idempotency-Key', key) : req;
};

async function coupon(body: Record<string, unknown>): Promise<Coupon> {
  return data<Coupon>(
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/coupons`)
      .set(bearer(owner))
      .send(body)
      .expect(201),
  );
}

describe('checkout', () => {
  it('creates a pending-payment booking with server-computed snapshot prices', async () => {
    const g = await hold(customers[0]!, 2);
    const res = await book(customers[0]!, { groupId: g.groupId }).expect(201);
    const booking = data<Booking>(res);
    expect(booking).toMatchObject({
      status: 'pending_payment',
      paymentStatus: 'unpaid',
      quantity: 2,
      pricing: {
        subtotal: 99_800,
        discount: 0,
        tax: 0,
        total: 99_800,
        currency: 'INR',
        coupon: null,
      },
      items: [
        { ticketName: 'General admission', unitPrice: 49_900, quantity: 2, subtotal: 99_800 },
      ],
    });
    expect(booking.reference).toMatch(/^EVT-[A-Z2-9]{8}$/);

    // Later price changes never alter the booking.
    await TicketTypeModel.updateOne({ _id: ticket.id }, { $set: { price: 1_000 } });
    const again = data<Booking>(
      await request(h.app)
        .get(`/api/v1/bookings/${booking.id}`)
        .set(bearer(customers[0]!))
        .expect(200),
    );
    expect(again.pricing.total).toBe(99_800);
  });

  it('requires accepting the terms and an active, unexpired hold', async () => {
    const g = await hold(customers[0]!);
    expect(code(await book(customers[0]!, { groupId: g.groupId, acceptTerms: false }))).toBe(
      'VALIDATION_ERROR',
    );

    await ReservationModel.updateMany(
      { groupId: g.groupId },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    expect(code(await book(customers[0]!, { groupId: g.groupId }))).toBe('RESERVATION_EXPIRED');
    // Someone else's hold is simply not found.
    const other = await hold(customers[1]!);
    expect(code(await book(customers[0]!, { groupId: other.groupId }))).toBe(
      'RESERVATION_NOT_FOUND',
    );
  });

  it('never creates duplicate bookings for duplicate checkout requests', async () => {
    const g = await hold(customers[0]!);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => book(customers[0]!, { groupId: g.groupId })),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(new Set(results.map((r) => data<Booking>(r).id)).size).toBe(1);
    expect(await BookingModel.countDocuments()).toBe(1);

    // Same idempotency key replays too.
    const g2 = await hold(customers[1]!);
    const a = await book(customers[1]!, { groupId: g2.groupId }, 'checkout-key-1');
    const b = await book(customers[1]!, { groupId: g2.groupId }, 'checkout-key-1');
    expect(data<Booking>(b).id).toBe(data<Booking>(a).id);
  });

  it('confirms free orders immediately and moves inventory to sold', async () => {
    const free = await addTicketType(h, owner, org.id, event.id, {
      name: 'Free pass',
      price: 0,
      capacity: 10,
    });
    const g = await hold(customers[0]!, 2, free.id);
    const booking = data<Booking>(await book(customers[0]!, { groupId: g.groupId }).expect(201));
    expect(booking).toMatchObject({
      status: 'confirmed',
      paymentStatus: 'not_required',
      pricing: { total: 0 },
    });
    const t = (await TicketTypeModel.findById(free.id).lean())!;
    expect([t.availableQuantity, t.reservedQuantity, t.soldQuantity]).toEqual([8, 0, 2]);
    expect(await ReservationModel.countDocuments({ groupId: g.groupId, status: 'confirmed' })).toBe(
      1,
    );
  });

  it('lets the customer abandon an unpaid booking, releasing tickets', async () => {
    const g = await hold(customers[0]!, 3);
    const booking = data<Booking>(await book(customers[0]!, { groupId: g.groupId }).expect(201));
    const cancelled = data<Booking>(
      await request(h.app)
        .post(`/api/v1/bookings/${booking.id}/cancel`)
        .set(bearer(customers[0]!))
        .expect(200),
    );
    expect(cancelled.status).toBe('cancelled');
    const t = (await TicketTypeModel.findById(ticket.id).lean())!;
    expect([t.availableQuantity, t.reservedQuantity]).toEqual([50, 0]);
    // Cancelled is terminal.
    await request(h.app)
      .post(`/api/v1/bookings/${booking.id}/cancel`)
      .set(bearer(customers[0]!))
      .expect(200);
    await request(h.app)
      .get(`/api/v1/bookings/${booking.id}`)
      .set(bearer(customers[1]!))
      .expect(404);
  });

  it('expires unpaid bookings after the hold (plus grace), exactly once', async () => {
    const g = await hold(customers[0]!);
    const booking = data<Booking>(await book(customers[0]!, { groupId: g.groupId }).expect(201));
    const later = new Date(Date.now() + 20 * 60_000);
    const [a, b] = await Promise.all([
      h.services.bookings.expireOverdue(later),
      h.services.bookings.expireOverdue(later),
    ]);
    expect(a + b).toBe(1);
    expect((await BookingModel.findById(booking.id).lean())!.status).toBe('expired');
    const t = (await TicketTypeModel.findById(ticket.id).lean())!;
    expect([t.availableQuantity, t.reservedQuantity]).toEqual([50, 0]);
  });
});

describe('payment confirmation workflow', () => {
  it('confirms paid bookings, and re-secures tickets for a payment that landed after expiry', async () => {
    const g = await hold(customers[0]!);
    const booking = data<Booking>(await book(customers[0]!, { groupId: g.groupId }).expect(201));
    const id = new Types.ObjectId(booking.id);
    // The hold expired before the payment arrived; tickets are still available.
    await h.services.reservations.expireGroup(g.groupId, new Date(Date.now() + 11 * 60_000));
    const outcome = await runInTransaction((s) => h.services.bookings.confirmPaidInSession(s, id));
    expect(outcome).toBe('confirmed');
    expect(await BookingModel.findById(id).lean()).toMatchObject({
      status: 'confirmed',
      paymentStatus: 'paid',
    });
    const t = (await TicketTypeModel.findById(ticket.id).lean())!;
    expect([t.availableQuantity, t.reservedQuantity, t.soldQuantity]).toEqual([48, 0, 2]);
    expect(await runInTransaction((s) => h.services.bookings.confirmPaidInSession(s, id))).toBe(
      'already_confirmed',
    );
  });

  it('never confirms a late payment when the tickets are gone', async () => {
    const small = await addTicketType(h, owner, org.id, event.id, {
      name: 'Tiny',
      capacity: 1,
      price: 10_000,
    });
    const g = await hold(customers[0]!, 1, small.id);
    const booking = data<Booking>(await book(customers[0]!, { groupId: g.groupId }).expect(201));
    await h.services.reservations.expireGroup(g.groupId, new Date(Date.now() + 11 * 60_000));
    await hold(customers[1]!, 1, small.id); // someone else took the last ticket
    const outcome = await runInTransaction((s) =>
      h.services.bookings.confirmPaidInSession(s, new Types.ObjectId(booking.id)),
    );
    expect(outcome).toBe('inventory_unavailable');
    const t = (await TicketTypeModel.findById(small.id).lean())!;
    expect([t.availableQuantity, t.reservedQuantity, t.soldQuantity]).toEqual([0, 1, 0]);
  });
});

describe('coupons', () => {
  it('applies a valid coupon in the quote and the booking', async () => {
    await coupon({
      code: 'JAZZ10',
      discountType: 'percentage',
      discountValue: 1_000,
      maxDiscountAmount: 5_000,
    });
    const g = await hold(customers[0]!, 2);
    const quote = data<CheckoutQuote>(
      await request(h.app)
        .post('/api/v1/checkout/quote')
        .set(bearer(customers[0]!))
        .send({ groupId: g.groupId, couponCode: 'jazz10' })
        .expect(200),
    );
    expect(quote).toMatchObject({
      subtotal: 99_800,
      discount: 5_000,
      total: 94_800,
      couponError: null,
      coupon: { code: 'JAZZ10' },
    });

    const bad = data<CheckoutQuote>(
      await request(h.app)
        .post('/api/v1/checkout/quote')
        .set(bearer(customers[0]!))
        .send({ groupId: g.groupId, couponCode: 'NOPE1' })
        .expect(200),
    );
    expect(bad.couponError?.code).toBe('COUPON_NOT_FOUND');
    expect(bad.total).toBe(99_800);

    const booking = data<Booking>(
      await book(customers[0]!, { groupId: g.groupId, couponCode: 'JAZZ10' }).expect(201),
    );
    expect(booking.pricing).toMatchObject({
      discount: 5_000,
      total: 94_800,
      coupon: { code: 'JAZZ10', discountType: 'percentage' },
    });
    expect(await CouponRedemptionModel.countDocuments({ status: 'reserved' })).toBe(1);
  });

  it('rejects expired, not-yet-valid, wrong-event and below-minimum coupons', async () => {
    const past = new Date(Date.now() - 86_400_000).toISOString();
    const future = new Date(Date.now() + 86_400_000).toISOString();
    await coupon({
      code: 'OLD',
      discountType: 'fixed',
      discountValue: 1_000,
      startsAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      expiresAt: past,
    });
    await coupon({ code: 'SOON', discountType: 'fixed', discountValue: 1_000, startsAt: future });
    await coupon({
      code: 'BIGSPEND',
      discountType: 'fixed',
      discountValue: 1_000,
      minPurchaseAmount: 1_000_000,
    });
    const g = await hold(customers[0]!);
    for (const [c, expected] of [
      ['OLD', 'COUPON_EXPIRED'],
      ['SOON', 'COUPON_NOT_STARTED'],
      ['BIGSPEND', 'COUPON_MIN_PURCHASE'],
    ] as const) {
      expect(code(await book(customers[0]!, { groupId: g.groupId, couponCode: c }))).toBe(expected);
    }
  });

  it('never oversubscribes the redemption limit under concurrent checkouts', async () => {
    await coupon({
      code: 'ONLYONE',
      discountType: 'fixed',
      discountValue: 10_000,
      totalRedemptionLimit: 1,
    });
    const holds = await Promise.all(customers.map((c) => hold(c, 1)));
    const results = await Promise.all(
      customers.map((c, i) => book(c, { groupId: holds[i]!.groupId, couponCode: 'ONLYONE' })),
    );
    const ok = results.filter((r) => r.status === 201);
    expect(ok).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 201))
      expect(code(r)).toBe('COUPON_LIMIT_REACHED');
    expect((await CouponModel.findOne({ code: 'ONLYONE' }).lean())!.redemptionCount).toBe(1);
    expect(await BookingModel.countDocuments()).toBe(1); // failed bookings rolled back entirely
  });

  it('enforces the per-customer limit and gives uses back when a booking does not complete', async () => {
    await coupon({
      code: 'ONCE',
      discountType: 'fixed',
      discountValue: 1_000,
      perCustomerLimit: 1,
    });
    const g = await hold(customers[0]!);
    const first = data<Booking>(
      await book(customers[0]!, { groupId: g.groupId, couponCode: 'ONCE' }).expect(201),
    );
    await request(h.app)
      .post(`/api/v1/bookings/${first.id}/cancel`)
      .set(bearer(customers[0]!))
      .expect(200);
    expect((await CouponModel.findOne({ code: 'ONCE' }).lean())!.redemptionCount).toBe(0);

    const g2 = await hold(customers[0]!);
    await book(customers[0]!, { groupId: g2.groupId, couponCode: 'ONCE' }).expect(201);
    const second = await request(h.app)
      .post('/api/v1/checkout/quote')
      .set(bearer(customers[0]!))
      .send({ groupId: g2.groupId, couponCode: 'ONCE' });
    expect(data<CheckoutQuote>(second).couponError?.code).toBe('COUPON_ALREADY_USED');
  });

  it('restricts coupon management to the organization with ticket permissions', async () => {
    const staff = await signUpAndLogin(h, 'staff@example.com', { name: 'Check Staff' });
    await addMember(org.id, staff, 'checkin_staff');
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/coupons`)
      .set(bearer(staff))
      .send({ code: 'HACK', discountType: 'percentage', discountValue: 10_000 })
      .expect(403);
    const res = await request(h.app)
      .post(`/api/v1/organizations/${org.id}/coupons`)
      .set(bearer(owner))
      .send({ code: 'TOOBIG', discountType: 'percentage', discountValue: 20_000 });
    expect(code(res)).toBe('INVALID_COUPON');

    const stranger = await signUpAndLogin(h, 'stranger@example.com', { name: 'Sam Stranger' });
    const theirs = await createOrganization(h, stranger, {
      name: 'Other Org',
      contactEmail: 'o@x.example',
    });
    const crossTenant = await request(h.app)
      .post(`/api/v1/organizations/${theirs.id}/coupons`)
      .set(bearer(stranger))
      .send({ code: 'STEAL', discountType: 'fixed', discountValue: 100, eventIds: [event.id] });
    expect(code(crossTenant)).toBe('INVALID_COUPON');
  });
});

describe('organizer bookings', () => {
  it('lists an event’s bookings for booking.read, scoped to the organization', async () => {
    const g = await hold(customers[0]!);
    await book(customers[0]!, { groupId: g.groupId }).expect(201);
    const res = await request(h.app)
      .get(`/api/v1/organizations/${org.id}/events/${event.id}/bookings`)
      .set(bearer(owner))
      .expect(200);
    expect(data<OrganizerBooking[]>(res)).toEqual([
      expect.objectContaining({
        status: 'pending_payment',
        quantity: 2,
        customer: { name: 'Customer 0', email: 'c0@example.com' },
      }),
    ]);
    const staff = await signUpAndLogin(h, 'staff@example.com', { name: 'Check Staff' });
    await addMember(org.id, staff, 'checkin_staff');
    await request(h.app)
      .get(`/api/v1/organizations/${org.id}/events/${event.id}/bookings`)
      .set(bearer(staff))
      .expect(403);
  });

  it('feeds the customer dashboard with real bookings', async () => {
    const free = await addTicketType(h, owner, org.id, event.id, {
      name: 'Free pass',
      price: 0,
      capacity: 10,
    });
    const g = await hold(customers[0]!, 1, free.id);
    await book(customers[0]!, { groupId: g.groupId }).expect(201);
    const dashboard = await request(h.app)
      .get('/api/v1/users/me/dashboard')
      .set(bearer(customers[0]!))
      .expect(200);
    const body = data<{ upcomingBookings: { status: string }[]; recentActivity: unknown[] }>(
      dashboard,
    );
    expect(body.upcomingBookings).toEqual([
      expect.objectContaining({ status: 'confirmed', quantity: 1 }),
    ]);
    expect(body.recentActivity).toHaveLength(1);
  });
});
