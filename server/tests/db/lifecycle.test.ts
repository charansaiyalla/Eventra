import type {
  Booking,
  Category,
  CheckoutQuote,
  MarketplaceHome,
  OrganizerEvent,
  PublicEventDetail,
  PublicEventSummary,
  Refund,
  ReservationGroup,
  TicketType,
  Venue,
} from '@eventra/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { PaymentModel } from '../../src/modules/payments/payment.model.js';
import type { PaymentOrderResponse } from '../../src/modules/payments/payments.service.js';
import { TicketTypeModel } from '../../src/modules/tickets/ticket-type.model.js';

import { bearer, createAuthHarness, signUpAndLogin } from './helpers/auth-harness.js';
import { useTestDatabase } from './helpers/db.js';
import { FakeMediaService } from './helpers/fake-media.js';
import {
  FakeRazorpay,
  TEST_RAZORPAY,
  checkoutSignature,
  webhookSignature,
} from './helpers/fake-razorpay.js';
import { createOrganization } from './helpers/org-harness.js';

useTestDatabase('lifecycle');

const data = <T>(res: request.Response) => (res.body as { data: T }).data;

/**
 * The full Eventra lifecycle (final acceptance check), through the HTTP API.
 * Only the external providers (Razorpay, Cloudinary) are in-memory fakes.
 */
describe('Eventra end-to-end lifecycle', () => {
  it('runs from category creation to a reconciled refund with consistent money and inventory', async () => {
    const razorpay = new FakeRazorpay();
    const media = new FakeMediaService();
    const h = createAuthHarness(
      { payments: { razorpay: TEST_RAZORPAY } },
      { paymentGateway: razorpay, media },
    );
    const admin = await signUpAndLogin(h, 'admin@example.com', {
      name: 'Ada Admin',
      platformRole: 'super_admin',
    });
    const organizer = await signUpAndLogin(h, 'organizer@example.com', {
      name: 'Olivia Organizer',
    });
    const customer = await signUpAndLogin(h, 'customer@example.com', { name: 'Cara Customer' });
    const api = (path: string) => `/api/v1${path}`;

    // 1. Platform administrator creates event categories.
    const music = data<Category>(
      await request(h.app)
        .post(api('/admin/categories'))
        .set(bearer(admin))
        .send({ name: 'Music', icon: 'music', isFeatured: true })
        .expect(201),
    );

    // 2-3. Organizer creates an event, saved as a draft.
    const org = await createOrganization(h, organizer, { name: 'Midnight Sound' });
    const o = (path: string) => api(`/organizations/${org.id}${path}`);
    const start = new Date(Date.now() + 10 * 86_400_000);
    start.setUTCHours(14, 0, 0, 0);
    let event = data<OrganizerEvent>(
      await request(h.app)
        .post(o('/events'))
        .set(bearer(organizer))
        .send({
          title: 'Midnight Jazz Session',
          summary: 'Three sets of live jazz',
          description: 'An evening of live jazz with guest musicians and a late bar.',
          categoryId: music.id,
          startsAt: start.toISOString(),
          endsAt: new Date(start.getTime() + 3 * 3_600_000).toISOString(),
          policies: {
            refundRules: {
              allowCancellation: true,
              requiresApproval: true,
              tiers: [{ hoursBeforeStart: 48, refundBps: 10_000 }],
            },
          },
        })
        .expect(201),
    );
    expect(event.status).toBe('draft');

    // 4. Venue and media.
    const venue = data<Venue>(
      await request(h.app)
        .post(o('/venues'))
        .set(bearer(organizer))
        .send({
          name: 'Lamakaan',
          location: {
            type: 'offline',
            city: 'Hyderabad',
            stateCode: 'TG',
            countryCode: 'IN',
            postalCode: '500034',
          },
          capacity: 300,
        })
        .expect(201),
    );
    event = data<OrganizerEvent>(
      await request(h.app)
        .patch(o(`/events/${event.id}`))
        .set(bearer(organizer))
        .send({ location: { type: 'offline', venueId: venue.id } })
        .expect(200),
    );
    expect(event.location, 'after venue patch').toMatchObject({
      venueId: venue.id,
      city: 'Hyderabad',
    });
    const cover = media.upload(`eventra/events/${event.id}`);
    const coverRes = await request(h.app)
      .put(o(`/events/${event.id}/media/cover`))
      .set(bearer(organizer))
      .send({ publicId: cover });
    expect(coverRes.status, JSON.stringify(coverRes.body)).toBe(200);

    // 5. Ticket types and inventory.
    const ticket = data<TicketType>(
      await request(h.app)
        .post(o(`/events/${event.id}/tickets`))
        .set(bearer(organizer))
        .send({ name: 'General admission', price: 99_900, capacity: 100 })
        .expect(201),
    );

    // 6. Publish.
    const published = await request(h.app)
      .post(o(`/events/${event.id}/publish`))
      .set(bearer(organizer))
      .send({});
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    await request(h.app)
      .post(api(`/admin/events/${event.id}/feature`))
      .set(bearer(admin))
      .send({ isFeatured: true })
      .expect(200);

    // 7. Customer discovers it on the homepage.
    const home = data<MarketplaceHome>(
      await request(h.app).get(api('/marketplace/home')).expect(200),
    );
    expect(home.featured.map((e) => e.title)).toContain('Midnight Jazz Session');

    // 8. Search and filter.
    const results = data<PublicEventSummary[]>(
      await request(h.app).get(api('/events?q=jazz&city=hyderabad&category=music')).expect(200),
    );
    expect(results.map((e) => e.id)).toEqual([event.id]);

    // 9. Event details.
    const detail = data<PublicEventDetail>(
      await request(h.app)
        .get(api(`/events/${event.slug}`))
        .expect(200),
    );
    expect(detail).toMatchObject({
      available: true,
      location: { venueName: 'Lamakaan' },
      tickets: [{ name: 'General admission', saleState: 'on_sale' }],
    });

    // 10. Wishlist.
    await request(h.app)
      .put(api(`/users/me/wishlist/${event.id}`))
      .set(bearer(customer))
      .expect(201);

    // 11-12. Select tickets; the backend atomically reserves inventory.
    const hold = data<ReservationGroup>(
      await request(h.app)
        .post(api('/reservations'))
        .set(bearer(customer))
        .send({ items: [{ ticketTypeId: ticket.id, quantity: 2 }] })
        .expect(201),
    );
    let t = (await TicketTypeModel.findById(ticket.id).lean())!;
    expect([t.availableQuantity, t.reservedQuantity, t.soldQuantity]).toEqual([98, 2, 0]);

    // 13-15. Checkout with a valid coupon; the backend creates the booking + price snapshot.
    await request(h.app)
      .post(o('/coupons'))
      .set(bearer(organizer))
      .send({ code: 'JAZZ10', discountType: 'percentage', discountValue: 1_000 })
      .expect(201);
    const quote = data<CheckoutQuote>(
      await request(h.app)
        .post(api('/checkout/quote'))
        .set(bearer(customer))
        .send({ groupId: hold.groupId, couponCode: 'JAZZ10' })
        .expect(200),
    );
    expect(quote).toMatchObject({ subtotal: 199_800, discount: 19_980, total: 179_820 });
    const booking = data<Booking>(
      await request(h.app)
        .post(api('/bookings'))
        .set(bearer(customer))
        .send({ groupId: hold.groupId, couponCode: 'JAZZ10', acceptTerms: true })
        .expect(201),
    );
    expect(booking).toMatchObject({ status: 'pending_payment', pricing: { total: 179_820 } });

    // 16. Razorpay order.
    const order = data<PaymentOrderResponse>(
      await request(h.app)
        .post(api(`/bookings/${booking.id}/payment-order`))
        .set(bearer(customer))
        .expect(200),
    );
    expect(order.amount).toBe(179_820);

    // 17-19. Customer pays; the callback is verified server-side; the webhook arrives too.
    const payment = razorpay.pay(order.orderId, 'captured');
    await request(h.app)
      .post(api('/payments/verify'))
      .set(bearer(customer))
      .send({
        razorpay_order_id: order.orderId,
        razorpay_payment_id: payment.id,
        razorpay_signature: checkoutSignature(order.orderId, payment.id),
      })
      .expect(200);
    const webhookBody = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: payment } },
    });
    await request(h.app)
      .post(api('/payments/webhooks/razorpay'))
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', webhookSignature(webhookBody))
      .set('X-Razorpay-Event-Id', 'evt_lifecycle_1')
      .send(webhookBody)
      .expect(200);

    // 20. Customer sees the confirmed booking.
    const confirmed = data<Booking>(
      await request(h.app)
        .get(api(`/bookings/${booking.id}`))
        .set(bearer(customer))
        .expect(200),
    );
    expect(confirmed).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
    t = (await TicketTypeModel.findById(ticket.id).lean())!;
    expect([t.availableQuantity, t.reservedQuantity, t.soldQuantity]).toEqual([98, 0, 2]);
    await h.services.outbox.dispatchDue();
    expect(h.mail.sent.filter((m) => m.category === 'booking_confirmed')).toHaveLength(1);

    // 21. Customer requests a refund under the event's policy; the organizer approves it.
    const requested = data<{ refund: Refund }>(
      await request(h.app)
        .post(api(`/bookings/${booking.id}/refunds`))
        .set(bearer(customer))
        .send({ note: 'Travel plans changed' })
        .expect(201),
    ).refund;
    expect(requested.amount).toBe(179_820);
    await request(h.app)
      .post(o(`/refunds/${requested.id}/approve`))
      .set(bearer(organizer))
      .expect(200);

    // 22. Razorpay processes it; reconciliation (no webhook) settles it.
    const providerRefund = [...razorpay.refunds.values()][0]!;
    razorpay.settleRefund(providerRefund.id, 'processed');
    await h.services.refunds.reconcile(new Date(Date.now() + 5 * 60_000));

    // 23. Money and inventory are consistent end to end.
    const final = data<Booking>(
      await request(h.app)
        .get(api(`/bookings/${booking.id}`))
        .set(bearer(customer))
        .expect(200),
    );
    expect(final).toMatchObject({
      status: 'refunded',
      paymentStatus: 'refunded',
      refundedAmount: 179_820,
    });
    const storedPayment = (await PaymentModel.findOne({ bookingId: booking.id }).lean())!;
    expect(storedPayment).toMatchObject({
      amount: 179_820,
      refundedAmount: 179_820,
      refundReserved: 0,
      status: 'captured',
    });
    expect(razorpay.payments.get(payment.id)!.amount_refunded).toBe(179_820);
    t = (await TicketTypeModel.findById(ticket.id).lean())!;
    expect([t.availableQuantity, t.reservedQuantity, t.soldQuantity]).toEqual([100, 0, 0]);
    expect(t.availableQuantity + t.reservedQuantity + t.soldQuantity).toBe(t.capacity);
  });
});
