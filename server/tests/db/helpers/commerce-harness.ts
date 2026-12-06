import type {
  Booking,
  Organization,
  OrganizerEvent,
  ReservationGroup,
  TicketType,
} from '@eventra/shared';
import request from 'supertest';

import type { AiProvider } from '../../../src/modules/ai/ai-provider.js';
import type { PaymentOrderResponse } from '../../../src/modules/payments/payments.service.js';

import {
  bearer,
  createAuthHarness,
  signUpAndLogin,
  type AuthHarness,
  type SignedIn,
} from './auth-harness.js';
import type { ConfigOverrides } from '../../helpers/test-app.js';

import { addTicketType, completeEventBody, createCategory } from './event-harness.js';
import { FakeRazorpay, TEST_RAZORPAY, checkoutSignature } from './fake-razorpay.js';
import { createOrganization } from './org-harness.js';

export const data = <T>(res: request.Response) => (res.body as { data: T }).data;

export interface CommerceWorld {
  h: AuthHarness;
  razorpay: FakeRazorpay;
  owner: SignedIn;
  org: Organization;
  event: OrganizerEvent;
  paid: TicketType;
  free: TicketType;
}

/** A published event with a paid (₹499) and a free ticket type, Razorpay faked. */
export async function createCommerceWorld(
  options: {
    startInDays?: number;
    eventBody?: Record<string, unknown>;
    aiProvider?: AiProvider | null;
    config?: ConfigOverrides;
  } = {},
): Promise<CommerceWorld> {
  const razorpay = new FakeRazorpay();
  const h = createAuthHarness(
    { payments: { razorpay: TEST_RAZORPAY }, ...options.config },
    {
      paymentGateway: razorpay,
      ...(options.aiProvider !== undefined && { aiProvider: options.aiProvider }),
    },
  );
  const owner = await signUpAndLogin(h, 'owner@example.com', { name: 'Olivia Owner' });
  const org = await createOrganization(h, owner);
  const categoryId = (await createCategory(h, 'Music')).id;
  const event = data<OrganizerEvent>(
    await request(h.app)
      .post(`/api/v1/organizations/${org.id}/events`)
      .set(bearer(owner))
      .send({ ...completeEventBody(categoryId, options.startInDays ?? 7), ...options.eventBody })
      .expect(201),
  );
  const paid = await addTicketType(h, owner, org.id, event.id, { price: 49_900, capacity: 20 });
  const free = await addTicketType(h, owner, org.id, event.id, {
    name: 'Community pass',
    price: 0,
    capacity: 20,
  });
  await request(h.app)
    .post(`/api/v1/organizations/${org.id}/events/${event.id}/publish`)
    .set(bearer(owner))
    .send({})
    .expect(200);
  return { h, razorpay, owner, org, event, paid, free };
}

async function holdAndBook(
  w: CommerceWorld,
  user: SignedIn,
  items: { ticketTypeId: string; quantity: number }[],
): Promise<Booking> {
  const hold = data<ReservationGroup>(
    await request(w.h.app)
      .post('/api/v1/reservations')
      .set(bearer(user))
      .send({ items })
      .expect(201),
  );
  return data<Booking>(
    await request(w.h.app)
      .post('/api/v1/bookings')
      .set(bearer(user))
      .send({ groupId: hold.groupId, acceptTerms: true })
      .expect(201),
  );
}

/** Reserve → book → Razorpay order → captured payment → verified. */
export async function paidBooking(
  w: CommerceWorld,
  user: SignedIn,
  quantity = 2,
): Promise<Booking> {
  const booking = await holdAndBook(w, user, [{ ticketTypeId: w.paid.id, quantity }]);
  const order = data<PaymentOrderResponse>(
    await request(w.h.app)
      .post(`/api/v1/bookings/${booking.id}/payment-order`)
      .set(bearer(user))
      .expect(200),
  );
  const payment = w.razorpay.pay(order.orderId, 'captured');
  await request(w.h.app)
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

/** Free orders are confirmed at booking time. */
export function freeBooking(w: CommerceWorld, user: SignedIn, quantity = 1): Promise<Booking> {
  return holdAndBook(w, user, [{ ticketTypeId: w.free.id, quantity }]);
}

/** Settles every pending fake refund as processed and delivers the webhook effects. */
export async function settleRefunds(w: CommerceWorld): Promise<void> {
  for (const refund of w.razorpay.refunds.values()) {
    if (refund.status !== 'pending') continue;
    const settled = w.razorpay.settleRefund(refund.id, 'processed');
    await w.h.services.refunds.applyProviderRefund(settled);
  }
}
