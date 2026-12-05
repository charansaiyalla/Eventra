import type {
  ApiErrorResponse,
  Booking,
  Organization,
  OrganizerEvent,
  ReservationGroup,
  TicketType,
} from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BookingModel } from '../../src/modules/bookings/booking.model.js';
import { OutboxMessageModel } from '../../src/modules/outbox/outbox.service.js';
import { PaymentModel, WebhookEventModel } from '../../src/modules/payments/payment.model.js';
import type {
  PaymentOrderResponse,
  PaymentResult,
} from '../../src/modules/payments/payments.service.js';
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
import {
  FakeRazorpay,
  TEST_RAZORPAY,
  checkoutSignature,
  webhookSignature,
} from './helpers/fake-razorpay.js';
import { createOrganization } from './helpers/org-harness.js';

useTestDatabase('payments');

let h: AuthHarness;
let razorpay: FakeRazorpay;
let owner: SignedIn;
let alice: SignedIn;
let org: Organization;
let event: OrganizerEvent;
let ticket: TicketType;

const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const data = <T>(res: request.Response) => (res.body as { data: T }).data;
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

beforeEach(async () => {
  razorpay = new FakeRazorpay();
  h = createAuthHarness({ payments: { razorpay: TEST_RAZORPAY } }, { paymentGateway: razorpay });
  owner = await signUpAndLogin(h, 'owner@example.com', { name: 'Olivia Owner' });
  alice = await signUpAndLogin(h, 'alice@example.com', { name: 'Alice Customer' });
  org = await createOrganization(h, owner);
  const categoryId = (await createCategory(h, 'Music')).id;
  event = data<OrganizerEvent>(
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events`)
      .set(bearer(owner))
      .send(completeEventBody(categoryId))
      .expect(201),
  );
  ticket = await addTicketType(h, owner, org.id, event.id, { price: 49_900, capacity: 5 });
  await request(h.app)
    .post(`/api/v1/organizations/${org.id}/events/${event.id}/publish`)
    .set(bearer(owner))
    .send({})
    .expect(200);
});

async function pendingBooking(user = alice, quantity = 2, ticketId = ticket.id): Promise<Booking> {
  const hold = data<ReservationGroup>(
    await request(h.app)
      .post('/api/v1/reservations')
      .set(bearer(user))
      .send({ items: [{ ticketTypeId: ticketId, quantity }] })
      .expect(201),
  );
  return data<Booking>(
    await request(h.app)
      .post('/api/v1/bookings')
      .set(bearer(user))
      .send({ groupId: hold.groupId, acceptTerms: true })
      .expect(201),
  );
}

async function order(booking: Booking, user = alice): Promise<PaymentOrderResponse> {
  return data<PaymentOrderResponse>(
    await request(h.app)
      .post(`/api/v1/bookings/${booking.id}/payment-order`)
      .set(bearer(user))
      .expect(200),
  );
}

const verify = (
  orderId: string,
  paymentId: string,
  signature = checkoutSignature(orderId, paymentId),
  user = alice,
) =>
  request(h.app).post('/api/v1/payments/verify').set(bearer(user)).send({
    razorpay_order_id: orderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: signature,
  });

function webhook(
  eventName: string,
  entity: unknown,
  eventId = `evt_${Math.random().toString(36).slice(2)}`,
  tamper = false,
) {
  const body = JSON.stringify({ event: eventName, payload: { payment: { entity } } });
  return request(h.app)
    .post('/api/v1/payments/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('X-Razorpay-Signature', webhookSignature(tamper ? `${body} ` : body))
    .set('X-Razorpay-Event-Id', eventId)
    .send(body);
}

async function inventory() {
  const t = (await TicketTypeModel.findById(ticket.id).lean())!;
  expect(t.availableQuantity + t.reservedQuantity + t.soldQuantity).toBe(t.capacity);
  return [t.availableQuantity, t.reservedQuantity, t.soldQuantity];
}

describe('payment orders', () => {
  it('creates one Razorpay order per booking with the exact amount and reuses it', async () => {
    const booking = await pendingBooking();
    const a = await order(booking);
    expect(a).toMatchObject({
      keyId: TEST_RAZORPAY.keyId,
      amount: 99_800,
      currency: 'INR',
      reference: booking.reference,
    });
    expect(JSON.stringify(a)).not.toContain(TEST_RAZORPAY.keySecret);
    const b = await order(booking);
    expect(b.orderId).toBe(a.orderId);
    expect(razorpay.orders.size).toBe(1);
  });

  it('refuses to start payment once the hold expired, or for someone else’s booking', async () => {
    const booking = await pendingBooking();
    const bob = await signUpAndLogin(h, 'bob@example.com', { name: 'Bob' });
    await request(h.app)
      .post(`/api/v1/bookings/${booking.id}/payment-order`)
      .set(bearer(bob))
      .expect(404);
    await ReservationModel.updateMany(
      { groupId: booking.reservationGroupId },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    expect(
      code(
        await request(h.app)
          .post(`/api/v1/bookings/${booking.id}/payment-order`)
          .set(bearer(alice)),
      ),
    ).toBe('RESERVATION_EXPIRED');
  });

  it('reports payments as unavailable without credentials', async () => {
    const plain = createAuthHarness({}, { paymentGateway: null });
    const user = await signUpAndLogin(plain, 'plain@example.com', { name: 'Plain' });
    const res = await request(plain.app)
      .post('/api/v1/bookings/64b000000000000000000000/payment-order')
      .set(bearer(user));
    expect(code(res)).toBe('PAYMENTS_DISABLED');
    expect(
      data<{ enabled: boolean }>(await request(plain.app).get('/api/v1/payments/config')).enabled,
    ).toBe(false);
  });
});

describe('checkout verification', () => {
  it('confirms only after server-side signature check and provider status', async () => {
    const booking = await pendingBooking();
    const o = await order(booking);
    const payment = razorpay.pay(o.orderId, 'captured');
    const res = await verify(o.orderId, payment.id).expect(200);
    expect(data<PaymentResult>(res)).toMatchObject({
      outcome: 'confirmed',
      bookingStatus: 'confirmed',
      paymentStatus: 'paid',
    });
    expect(await inventory()).toEqual([3, 0, 2]);
    expect(await OutboxMessageModel.countDocuments({ type: 'email.booking_confirmed' })).toBe(1);

    // Repeated callbacks change nothing.
    expect(data<PaymentResult>(await verify(o.orderId, payment.id).expect(200)).outcome).toBe(
      'unchanged',
    );
    expect(await inventory()).toEqual([3, 0, 2]);
  });

  it('rejects invalid signatures and payments from other orders', async () => {
    const booking = await pendingBooking();
    const o = await order(booking);
    const payment = razorpay.pay(o.orderId, 'captured');
    expect(code(await verify(o.orderId, payment.id, 'a'.repeat(64)))).toBe('INVALID_SIGNATURE');
    expect((await BookingModel.findById(booking.id).lean())!.status).toBe('pending_payment');

    const other = await pendingBooking(
      await signUpAndLogin(h, 'carol@example.com', { name: 'Carol' }),
      1,
    );
    const otherOrder = await razorpay.createOrder({
      amount: other.pricing.total,
      currency: 'INR',
      receipt: 'x',
    });
    const foreign = razorpay.pay(otherOrder.id, 'captured');
    // Valid signature for (our order, their payment) is impossible to forge; but even a
    // correctly signed pair is rejected if Razorpay says the payment is for another order.
    expect(code(await verify(o.orderId, foreign.id))).toBe('ORDER_MISMATCH');
  });

  it('never trusts the amount: a mismatch is flagged for refund, not confirmed', async () => {
    const booking = await pendingBooking();
    const o = await order(booking);
    const payment = razorpay.pay(o.orderId, 'captured', { amount: 100 });
    expect(data<PaymentResult>(await verify(o.orderId, payment.id).expect(200)).outcome).toBe(
      'needs_review',
    );
    expect((await BookingModel.findById(booking.id).lean())!.status).toBe('pending_payment');
    expect(await OutboxMessageModel.countDocuments({ type: 'refund.required' })).toBe(1);
    expect(await PaymentModel.countDocuments({ needsReview: true })).toBe(1);
  });

  it('captures authorized payments before confirming', async () => {
    const booking = await pendingBooking();
    const o = await order(booking);
    const payment = razorpay.pay(o.orderId, 'authorized');
    expect(data<PaymentResult>(await verify(o.orderId, payment.id).expect(200)).outcome).toBe(
      'confirmed',
    );
    expect(razorpay.calls).toContain('capturePayment');
  });

  it('defers to reconciliation when Razorpay times out, and settles later', async () => {
    const booking = await pendingBooking();
    const o = await order(booking);
    const payment = razorpay.pay(o.orderId, 'captured');
    razorpay.failNext('fetchPayment');
    expect(data<PaymentResult>(await verify(o.orderId, payment.id).expect(200)).outcome).toBe(
      'pending_verification',
    );
    expect((await BookingModel.findById(booking.id).lean())!.paymentStatus).toBe('pending');
    // The booking can't expire while a payment is in flight.
    expect(await h.services.bookings.expireOverdue(later(30))).toBe(0);

    const result = await h.services.payments.reconcile(later(3));
    expect(result.changed).toBe(1);
    expect((await BookingModel.findById(booking.id).lean())!.status).toBe('confirmed');
  });

  it('survives a backend failure after the provider succeeded (rolled back, reconciled)', async () => {
    const booking = await pendingBooking();
    const o = await order(booking);
    const payment = razorpay.pay(o.orderId, 'captured');
    const spy = vi
      .spyOn(h.services.bookings, 'confirmPaidInSession')
      .mockRejectedValueOnce(new Error('database exploded'));
    await verify(o.orderId, payment.id).expect(500);
    spy.mockRestore();
    // The transaction rolled back: nothing half-applied.
    expect((await PaymentModel.findOne({ providerOrderId: o.orderId }).lean())!.status).not.toBe(
      'captured',
    );
    expect(await inventory()).toEqual([3, 2, 0]);
    await h.services.payments.reconcile(later(3));
    expect((await BookingModel.findById(booking.id).lean())!.status).toBe('confirmed');
    expect(await inventory()).toEqual([3, 0, 2]);
  });
});

describe('payment after reservation expiry', () => {
  it('re-secures the tickets when still available', async () => {
    const booking = await pendingBooking();
    const o = await order(booking);
    await h.services.reservations.expireGroup(booking.reservationGroupId, later(11));
    await h.services.bookings.expireOverdue(later(14));
    expect((await BookingModel.findById(booking.id).lean())!.status).toBe('expired');

    const payment = razorpay.pay(o.orderId, 'captured');
    expect(data<PaymentResult>(await verify(o.orderId, payment.id).expect(200)).outcome).toBe(
      'confirmed',
    );
    expect(await inventory()).toEqual([3, 0, 2]);
  });

  it('never confirms without inventory: refund is queued and the sale is not double-counted', async () => {
    const booking = await pendingBooking(alice, 5);
    const o = await order(booking);
    await h.services.reservations.expireGroup(booking.reservationGroupId, later(11));
    const bob = await signUpAndLogin(h, 'bob@example.com', { name: 'Bob' });
    await pendingBooking(bob, 5); // tickets went to Bob

    const payment = razorpay.pay(o.orderId, 'captured');
    expect(data<PaymentResult>(await verify(o.orderId, payment.id).expect(200)).outcome).toBe(
      'needs_review',
    );
    const stored = (await BookingModel.findById(booking.id).lean())!;
    expect(stored).toMatchObject({
      status: 'refund_pending',
      paymentStatus: 'refund_pending',
      needsReview: true,
    });
    expect(await OutboxMessageModel.countDocuments({ type: 'refund.required' })).toBe(1);
    expect(await inventory()).toEqual([0, 5, 0]);
  });
});

describe('webhooks', () => {
  it('verifies the raw-body signature and processes each event once', async () => {
    const booking = await pendingBooking();
    const o = await order(booking);
    const payment = razorpay.pay(o.orderId, 'captured');

    expect(code(await webhook('payment.captured', payment, 'evt_bad', true))).toBe(
      'INVALID_SIGNATURE',
    );
    expect(
      data<{ outcome: string }>(await webhook('payment.captured', payment, 'evt_1').expect(200))
        .outcome,
    ).toBe('processed');
    expect(
      data<{ outcome: string }>(await webhook('payment.captured', payment, 'evt_1').expect(200))
        .outcome,
    ).toBe('duplicate');
    expect(await WebhookEventModel.countDocuments()).toBe(1);
    expect(await inventory()).toEqual([3, 0, 2]);
    expect((await BookingModel.findById(booking.id).lean())!.status).toBe('confirmed');
  });

  it('handles out-of-order events: a stale failure never overrides a capture', async () => {
    const booking = await pendingBooking();
    const o = await order(booking);
    const failedAttempt = razorpay.pay(o.orderId, 'failed');
    const success = razorpay.pay(o.orderId, 'captured');
    await webhook('payment.captured', success).expect(200);
    await webhook('payment.failed', failedAttempt).expect(200);
    expect(await BookingModel.findById(booking.id).lean()).toMatchObject({
      status: 'confirmed',
      paymentStatus: 'paid',
    });
  });

  it('marks failures, lets the customer retry the same order, then confirms', async () => {
    const booking = await pendingBooking();
    const o = await order(booking);
    await webhook('payment.failed', razorpay.pay(o.orderId, 'failed')).expect(200);
    expect(await BookingModel.findById(booking.id).lean()).toMatchObject({
      status: 'payment_failed',
      paymentStatus: 'failed',
    });
    expect(await OutboxMessageModel.countDocuments({ type: 'email.payment_failed' })).toBe(1);

    const retry = await order(booking);
    expect(retry.orderId).toBe(o.orderId);
    await webhook('payment.captured', razorpay.pay(o.orderId, 'captured')).expect(200);
    expect((await BookingModel.findById(booking.id).lean())!.status).toBe('confirmed');
  });

  it('recovers a missing webhook through reconciliation', async () => {
    const booking = await pendingBooking();
    const o = await order(booking);
    razorpay.pay(o.orderId, 'captured'); // customer paid; no callback, no webhook
    await h.services.payments.reconcile(later(3));
    expect((await BookingModel.findById(booking.id).lean())!.status).toBe('confirmed');
  });

  it('ignores events for orders that are not ours', async () => {
    const foreign = await razorpay.createOrder({ amount: 500, currency: 'INR', receipt: 'x' });
    const res = await webhook('payment.captured', razorpay.pay(foreign.id, 'captured')).expect(200);
    expect(data<{ outcome: string }>(res).outcome).toBe('ignored');
  });
});

describe('notifications', () => {
  it('delivers the confirmation email through the outbox, exactly once', async () => {
    const booking = await pendingBooking();
    const o = await order(booking);
    await verify(o.orderId, razorpay.pay(o.orderId, 'captured').id).expect(200);
    await Promise.all([h.services.outbox.dispatchDue(), h.services.outbox.dispatchDue()]);
    const sent = h.mail.sent.filter((m) => m.category === 'booking_confirmed');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('alice@example.com');
    expect(sent[0]!.text).toContain(booking.reference);
  });
});
