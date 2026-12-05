import type {
  ApiErrorResponse,
  Booking,
  Organization,
  OrganizerEvent,
  Refund,
  RefundEligibility,
  ReservationGroup,
  TicketType,
} from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { BookingModel } from '../../src/modules/bookings/booking.model.js';
import { EventModel } from '../../src/modules/events/event.model.js';
import { OutboxMessageModel } from '../../src/modules/outbox/outbox.service.js';
import { PaymentModel } from '../../src/modules/payments/payment.model.js';
import type { PaymentOrderResponse } from '../../src/modules/payments/payments.service.js';
import { RefundModel } from '../../src/modules/refunds/refund.model.js';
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
import {
  FakeRazorpay,
  TEST_RAZORPAY,
  checkoutSignature,
  webhookSignature,
} from './helpers/fake-razorpay.js';
import { addMember, createOrganization } from './helpers/org-harness.js';

useTestDatabase('refunds');

let h: AuthHarness;
let razorpay: FakeRazorpay;
let owner: SignedIn;
let org: Organization;
let event: OrganizerEvent;
let ticket: TicketType;
let customers: SignedIn[];

const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const data = <T>(res: request.Response) => (res.body as { data: T }).data;
const RULES = {
  allowCancellation: true,
  requiresApproval: true,
  tiers: [
    { hoursBeforeStart: 120, refundBps: 10_000 },
    { hoursBeforeStart: 24, refundBps: 5_000 },
  ],
};

beforeEach(async () => {
  razorpay = new FakeRazorpay();
  h = createAuthHarness({ payments: { razorpay: TEST_RAZORPAY } }, { paymentGateway: razorpay });
  owner = await signUpAndLogin(h, 'owner@example.com', { name: 'Olivia Owner' });
  org = await createOrganization(h, owner);
  const categoryId = (await createCategory(h, 'Music')).id;
  event = data<OrganizerEvent>(
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events`)
      .set(bearer(owner))
      .send({ ...completeEventBody(categoryId, 7), policies: { refundRules: RULES } })
      .expect(201),
  );
  ticket = await addTicketType(h, owner, org.id, event.id, { price: 49_900, capacity: 10 });
  await request(h.app)
    .post(`/api/v1/organizations/${org.id}/events/${event.id}/publish`)
    .set(bearer(owner))
    .send({})
    .expect(200);
  customers = [];
  for (let i = 0; i < 3; i += 1)
    customers.push(await signUpAndLogin(h, `c${i}@example.com`, { name: `Customer ${i}` }));
});

async function paidBooking(user: SignedIn, quantity = 2): Promise<Booking> {
  const hold = data<ReservationGroup>(
    await request(h.app)
      .post('/api/v1/reservations')
      .set(bearer(user))
      .send({ items: [{ ticketTypeId: ticket.id, quantity }] })
      .expect(201),
  );
  const booking = data<Booking>(
    await request(h.app)
      .post('/api/v1/bookings')
      .set(bearer(user))
      .send({ groupId: hold.groupId, acceptTerms: true })
      .expect(201),
  );
  const order = data<PaymentOrderResponse>(
    await request(h.app)
      .post(`/api/v1/bookings/${booking.id}/payment-order`)
      .set(bearer(user))
      .expect(200),
  );
  const payment = razorpay.pay(order.orderId, 'captured');
  await request(h.app)
    .post('/api/v1/payments/verify')
    .set(bearer(user))
    .send({
      razorpay_order_id: order.orderId,
      razorpay_payment_id: payment.id,
      razorpay_signature: checkoutSignature(order.orderId, payment.id),
    })
    .expect(200);
  return booking;
}

const requestRefund = (user: SignedIn, bookingId: string) =>
  request(h.app)
    .post(`/api/v1/bookings/${bookingId}/refunds`)
    .set(bearer(user))
    .send({ note: 'Cannot make it' });

function refundWebhook(
  eventName: string,
  refund: unknown,
  eventId = `evt_${Math.random().toString(36).slice(2)}`,
) {
  const body = JSON.stringify({ event: eventName, payload: { refund: { entity: refund } } });
  return request(h.app)
    .post('/api/v1/payments/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('X-Razorpay-Signature', webhookSignature(body))
    .set('X-Razorpay-Event-Id', eventId)
    .send(body);
}

async function settleAll(status: 'processed' | 'failed', withWebhook = true) {
  for (const refund of razorpay.refunds.values()) {
    if (refund.status !== 'pending') continue;
    const settled = razorpay.settleRefund(refund.id, status);
    if (withWebhook) await refundWebhook(`refund.${status}`, settled).expect(200);
  }
}

async function inventory() {
  const t = (await TicketTypeModel.findById(ticket.id).lean())!;
  expect(t.availableQuantity + t.reservedQuantity + t.soldQuantity).toBe(t.capacity);
  return [t.availableQuantity, t.reservedQuantity, t.soldQuantity];
}

async function balances(bookingId: string) {
  const p = (await PaymentModel.findOne({ bookingId, status: 'captured' }).lean())!;
  expect(p.refundedAmount + p.refundReserved).toBeLessThanOrEqual(p.amount);
  return { refunded: p.refundedAmount, reserved: p.refundReserved };
}

describe('eligibility (configurable policy)', () => {
  it('follows the event’s refund tiers', async () => {
    const booking = await paidBooking(customers[0]!);
    let e = data<RefundEligibility>(
      await request(h.app)
        .get(`/api/v1/bookings/${booking.id}/refund-eligibility`)
        .set(bearer(customers[0]!))
        .expect(200),
    );
    expect(e).toMatchObject({
      eligible: true,
      amount: 99_800,
      refundBps: 10_000,
      requiresApproval: true,
    });

    // Two days before the event: the 50% tier applies.
    const start = new Date(Date.now() + 48 * 3_600_000);
    await EventModel.updateOne(
      { _id: event.id },
      { $set: { startsAt: start, endsAt: new Date(start.getTime() + 3_600_000) } },
    );
    e = data<RefundEligibility>(
      await request(h.app)
        .get(`/api/v1/bookings/${booking.id}/refund-eligibility`)
        .set(bearer(customers[0]!)),
    );
    expect(e).toMatchObject({ eligible: true, amount: 49_900, refundBps: 5_000 });

    // Policy off: not eligible, with a reason.
    await EventModel.updateOne(
      { _id: event.id },
      { $set: { 'policies.refundRules.allowCancellation': false } },
    );
    e = data<RefundEligibility>(
      await request(h.app)
        .get(`/api/v1/bookings/${booking.id}/refund-eligibility`)
        .set(bearer(customers[0]!)),
    );
    expect(e).toMatchObject({ eligible: false, reason: "This event doesn't allow cancellations." });
    expect(code(await requestRefund(customers[0]!, booking.id))).toBe('REFUND_NOT_ELIGIBLE');
  });
});

describe('customer refunds', () => {
  it('runs a full refund: request → approve → Razorpay → succeeded, exactly once', async () => {
    const booking = await paidBooking(customers[0]!);
    const res = await requestRefund(customers[0]!, booking.id).expect(201);
    const refund = data<{ refund: Refund }>(res).refund;
    expect(refund).toMatchObject({
      status: 'requested',
      amount: 99_800,
      reason: 'customer_request',
    });
    expect(await BookingModel.findById(booking.id).lean()).toMatchObject({
      status: 'refund_pending',
      paymentStatus: 'refund_pending',
    });
    expect(await balances(booking.id)).toEqual({ refunded: 0, reserved: 99_800 });

    const approved = data<Refund>(
      await request(h.app)
        .post(`/api/v1/organizations/${org.id}/refunds/${refund.id}/approve`)
        .set(bearer(owner))
        .expect(200),
    );
    // Asked for, not yet done: never claimed as succeeded.
    expect(approved.status).toBe('processing');
    expect(razorpay.refunds.size).toBe(1);

    await settleAll('processed');
    const stored = (await RefundModel.findById(refund.id).lean())!;
    expect(stored.status).toBe('succeeded');
    expect(await BookingModel.findById(booking.id).lean()).toMatchObject({
      status: 'refunded',
      paymentStatus: 'refunded',
      refundedAmount: 99_800,
    });
    expect(await balances(booking.id)).toEqual({ refunded: 99_800, reserved: 0 });
    expect(await inventory()).toEqual([10, 0, 0]); // tickets returned to sale

    // Duplicate webhook for the same refund: no double accounting.
    const providerRefund = razorpay.refunds.get(stored.providerRefundId!)!;
    await refundWebhook('refund.processed', providerRefund).expect(200);
    expect(await balances(booking.id)).toEqual({ refunded: 99_800, reserved: 0 });
    expect(await OutboxMessageModel.countDocuments({ type: 'email.refund_update' })).toBe(2); // processing + succeeded
  });

  it('blocks duplicate and concurrent refund requests', async () => {
    const booking = await paidBooking(customers[0]!);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => requestRefund(customers[0]!, booking.id)),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await RefundModel.countDocuments({ bookingId: booking.id })).toBe(1);
    expect(await balances(booking.id)).toEqual({ refunded: 0, reserved: 99_800 });
  });

  it('rejections restore the booking and release the reserved balance', async () => {
    const booking = await paidBooking(customers[0]!);
    const refund = data<{ refund: Refund }>(
      await requestRefund(customers[0]!, booking.id).expect(201),
    ).refund;
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/refunds/${refund.id}/reject`)
      .set(bearer(owner))
      .send({ reason: 'Outside the stated policy window' })
      .expect(200);
    expect(await BookingModel.findById(booking.id).lean()).toMatchObject({
      status: 'confirmed',
      paymentStatus: 'paid',
    });
    expect(await balances(booking.id)).toEqual({ refunded: 0, reserved: 0 });
    expect(razorpay.refunds.size).toBe(0);
  });

  it('cancels free bookings directly and restocks the tickets', async () => {
    const free = await addTicketType(h, owner, org.id, event.id, {
      name: 'Free',
      price: 0,
      capacity: 5,
    });
    const hold = data<ReservationGroup>(
      await request(h.app)
        .post('/api/v1/reservations')
        .set(bearer(customers[1]!))
        .send({ items: [{ ticketTypeId: free.id, quantity: 2 }] })
        .expect(201),
    );
    const booking = data<Booking>(
      await request(h.app)
        .post('/api/v1/bookings')
        .set(bearer(customers[1]!))
        .send({ groupId: hold.groupId, acceptTerms: true })
        .expect(201),
    );
    const res = await requestRefund(customers[1]!, booking.id).expect(201);
    expect(data<{ refund: Refund | null }>(res).refund).toBeNull();
    expect((await BookingModel.findById(booking.id).lean())!.status).toBe('cancelled');
    const t = (await TicketTypeModel.findById(free.id).lean())!;
    expect([t.availableQuantity, t.soldQuantity]).toEqual([5, 0]);
  });
});

describe('organizer refunds and financial consistency', () => {
  it('supports partial refunds and never exceeds the captured amount', async () => {
    const booking = await paidBooking(customers[0]!);
    const url = `/api/v1/organizations/${org.id}/bookings/${booking.id}/refunds`;
    await request(h.app).post(url).set(bearer(owner)).send({ amount: 60_000 }).expect(201);
    await settleAll('processed');
    expect(await BookingModel.findById(booking.id).lean()).toMatchObject({
      status: 'partially_refunded',
      refundedAmount: 60_000,
    });

    expect(code(await request(h.app).post(url).set(bearer(owner)).send({ amount: 50_000 }))).toBe(
      'INVALID_REFUND_AMOUNT',
    );
    await request(h.app).post(url).set(bearer(owner)).send({}).expect(201); // the remaining 39,800
    await settleAll('processed');
    expect(await BookingModel.findById(booking.id).lean()).toMatchObject({
      status: 'refunded',
      refundedAmount: 99_800,
    });
    expect(await balances(booking.id)).toEqual({ refunded: 99_800, reserved: 0 });
    expect(code(await request(h.app).post(url).set(bearer(owner)).send({ amount: 1 }))).toBe(
      'REFUND_NOT_ELIGIBLE',
    );
  });

  it('handles a failed refund without marking anything refunded', async () => {
    const booking = await paidBooking(customers[0]!);
    razorpay.failNext('createRefund', 1, false);
    const refund = data<Refund>(
      await request(h.app)
        .post(`/api/v1/organizations/${org.id}/bookings/${booking.id}/refunds`)
        .set(bearer(owner))
        .send({})
        .expect(201),
    );
    expect(refund.status).toBe('failed');
    expect(await BookingModel.findById(booking.id).lean()).toMatchObject({
      status: 'confirmed',
      paymentStatus: 'paid',
      refundedAmount: 0,
    });
    expect(await balances(booking.id)).toEqual({ refunded: 0, reserved: 0 });

    // A refund that Razorpay accepts but then fails is also undone.
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/bookings/${booking.id}/refunds`)
      .set(bearer(owner))
      .send({})
      .expect(201);
    await settleAll('failed');
    expect(await BookingModel.findById(booking.id).lean()).toMatchObject({
      status: 'confirmed',
      refundedAmount: 0,
    });
    expect(await balances(booking.id)).toEqual({ refunded: 0, reserved: 0 });
  });

  it('reconciles an uncertain refund call without refunding twice', async () => {
    const booking = await paidBooking(customers[0]!);
    razorpay.loseNextRefundResponse = true; // Razorpay created it, but we never heard back
    const refund = data<Refund>(
      await request(h.app)
        .post(`/api/v1/organizations/${org.id}/bookings/${booking.id}/refunds`)
        .set(bearer(owner))
        .send({})
        .expect(201),
    );
    expect(refund.status).toBe('processing');
    expect((await RefundModel.findById(refund.id).lean())!.providerRefundId).toBeNull();

    await h.services.refunds.reconcile(new Date(Date.now() + 5 * 60_000));
    expect(razorpay.refunds.size).toBe(1); // found by receipt, not created again
    expect((await RefundModel.findById(refund.id).lean())!.providerRefundId).not.toBeNull();

    await settleAll('processed', false); // no webhook either
    await h.services.refunds.reconcile(new Date(Date.now() + 10 * 60_000));
    expect((await RefundModel.findById(refund.id).lean())!.status).toBe('succeeded');
    expect(await balances(booking.id)).toEqual({ refunded: 99_800, reserved: 0 });
  });

  it('requires refund.manage to approve and finance.read to list; isolates tenants', async () => {
    const booking = await paidBooking(customers[0]!);
    const refund = data<{ refund: Refund }>(
      await requestRefund(customers[0]!, booking.id).expect(201),
    ).refund;
    const manager = await signUpAndLogin(h, 'manager@example.com', { name: 'Eve Manager' });
    const finance = await signUpAndLogin(h, 'finance@example.com', { name: 'Fin Manager' });
    await addMember(org.id, manager, 'event_manager');
    await addMember(org.id, finance, 'finance_manager');
    await request(h.app)
      .get(`/api/v1/organizations/${org.id}/refunds`)
      .set(bearer(manager))
      .expect(403);
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/refunds/${refund.id}/approve`)
      .set(bearer(manager))
      .expect(403);
    const list = await request(h.app)
      .get(`/api/v1/organizations/${org.id}/refunds?status=requested`)
      .set(bearer(finance))
      .expect(200);
    expect(data<Refund[]>(list)).toEqual([
      expect.objectContaining({
        id: refund.id,
        customer: { name: 'Customer 0', email: 'c0@example.com' },
      }),
    ]);

    const stranger = await signUpAndLogin(h, 'stranger@example.com', { name: 'Sam' });
    const theirs = await createOrganization(h, stranger, {
      name: 'Other Org',
      contactEmail: 'o@x.example',
    });
    await request(h.app)
      .post(`/api/v1/organizations/${theirs.id}/refunds/${refund.id}/approve`)
      .set(bearer(stranger))
      .expect(404);
    await request(h.app)
      .post(`/api/v1/organizations/${theirs.id}/bookings/${booking.id}/refunds`)
      .set(bearer(stranger))
      .send({})
      .expect(404);
  });
});

describe('event cancellation', () => {
  it('refunds paid bookings, cancels unpaid and free ones, notifies everyone, idempotently', async () => {
    const paidA = await paidBooking(customers[0]!, 2);
    const paidB = await paidBooking(customers[1]!, 1);
    // Customer B had a pending request: superseded by the full refund.
    await requestRefund(customers[1]!, paidB.id).expect(201);
    const hold = data<ReservationGroup>(
      await request(h.app)
        .post('/api/v1/reservations')
        .set(bearer(customers[2]!))
        .send({ items: [{ ticketTypeId: ticket.id, quantity: 1 }] })
        .expect(201),
    );
    const unpaid = data<Booking>(
      await request(h.app)
        .post('/api/v1/bookings')
        .set(bearer(customers[2]!))
        .send({ groupId: hold.groupId, acceptTerms: true })
        .expect(201),
    );

    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events/${event.id}/cancel`)
      .set(bearer(owner))
      .send({ reason: 'Venue flooded after heavy rain' })
      .expect(200);
    // No new reservations, holds released immediately.
    expect(
      code(
        await request(h.app)
          .post('/api/v1/reservations')
          .set(bearer(customers[2]!))
          .send({ items: [{ ticketTypeId: ticket.id, quantity: 1 }] }),
      ),
    ).toBe('EVENT_NOT_ON_SALE');
    expect(await inventory()).toEqual([7, 0, 3]);

    await h.services.outbox.dispatchDue(); // fan-out + refund processing
    await h.services.refunds.sweepCancelledEvents(); // resumable: no duplicates
    await h.services.outbox.dispatchDue();

    const refunds = await RefundModel.find({ reason: 'event_cancelled' }).lean();
    expect(refunds.map((r) => r.amount).sort((a, b) => a - b)).toEqual([49_900, 99_800]);
    expect(
      await RefundModel.countDocuments({ reason: 'customer_request', status: 'rejected' }),
    ).toBe(1);
    expect((await BookingModel.findById(unpaid.id).lean())!.status).toBe('cancelled');
    expect(await OutboxMessageModel.countDocuments({ type: 'email.event_cancelled' })).toBe(2);
    // Requested, not claimed: still processing until Razorpay confirms.
    expect(refunds.every((r) => r.status === 'processing')).toBe(true);

    await settleAll('processed');
    for (const id of [paidA.id, paidB.id]) {
      expect(await BookingModel.findById(id).lean()).toMatchObject({
        status: 'refunded',
        paymentStatus: 'refunded',
      });
      expect((await balances(id)).reserved).toBe(0);
    }
    // History is preserved.
    expect(await PaymentModel.countDocuments({ status: 'captured' })).toBe(2);
  });

  it('refunds a payment that arrived after the tickets were gone', async () => {
    const small = await addTicketType(h, owner, org.id, event.id, {
      name: 'Tiny',
      capacity: 1,
      price: 10_000,
    });
    const hold = data<ReservationGroup>(
      await request(h.app)
        .post('/api/v1/reservations')
        .set(bearer(customers[0]!))
        .send({ items: [{ ticketTypeId: small.id, quantity: 1 }] })
        .expect(201),
    );
    const booking = data<Booking>(
      await request(h.app)
        .post('/api/v1/bookings')
        .set(bearer(customers[0]!))
        .send({ groupId: hold.groupId, acceptTerms: true })
        .expect(201),
    );
    const order = data<PaymentOrderResponse>(
      await request(h.app)
        .post(`/api/v1/bookings/${booking.id}/payment-order`)
        .set(bearer(customers[0]!))
        .expect(200),
    );
    await h.services.reservations.expireGroup(hold.groupId, new Date(Date.now() + 11 * 60_000));
    await request(h.app)
      .post('/api/v1/reservations')
      .set(bearer(customers[1]!))
      .send({ items: [{ ticketTypeId: small.id, quantity: 1 }] })
      .expect(201);

    const payment = razorpay.pay(order.orderId, 'captured');
    await request(h.app)
      .post('/api/v1/payments/verify')
      .set(bearer(customers[0]!))
      .send({
        razorpay_order_id: order.orderId,
        razorpay_payment_id: payment.id,
        razorpay_signature: checkoutSignature(order.orderId, payment.id),
      })
      .expect(200);
    await h.services.outbox.dispatchDue(); // refund.required → system refund
    expect(
      await RefundModel.countDocuments({ reason: 'inventory_unavailable', status: 'processing' }),
    ).toBe(1);
    await settleAll('processed');
    expect(await BookingModel.findById(booking.id).lean()).toMatchObject({
      status: 'refunded',
      paymentStatus: 'refunded',
      refundedAmount: 10_000,
    });
  });
});
