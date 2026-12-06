import type { ApiErrorResponse, Campaign, CheckinResult, Refund } from '@eventra/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { IssuedTicketModel } from '../../src/modules/digital-tickets/issued-ticket.model.js';
import { CampaignModel } from '../../src/modules/marketing/marketing.model.js';
import { ReviewModel } from '../../src/modules/reviews/review.model.js';
import { UserModel } from '../../src/modules/users/user.model.js';

import { bearer, signUpAndLogin } from './helpers/auth-harness.js';
import { createCommerceWorld, data, paidBooking } from './helpers/commerce-harness.js';
import { useTestDatabase } from './helpers/db.js';
import { addMember } from './helpers/org-harness.js';

useTestDatabase('hardening');

const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const RULES = {
  policies: {
    refundRules: {
      allowCancellation: true,
      requiresApproval: true,
      tiers: [{ hoursBeforeStart: 24, refundBps: 10_000 }],
    },
  },
};

async function credential(w: Awaited<ReturnType<typeof createCommerceWorld>>, bookingId: string) {
  const t = (await IssuedTicketModel.findOne({ bookingId }).select('+credentialNonce').lean())!;
  return {
    ticketId: t.ticketId,
    code: w.h.services.issuedTickets.credentialFor(t.credentialNonce),
  };
}

describe('audit fix: cancellation in progress', () => {
  it('a ticket cannot be scanned while its customer cancellation is pending; it scans again if declined', async () => {
    const w = await createCommerceWorld({ eventBody: RULES });
    const cora = await signUpAndLogin(w.h, 'cora@example.com', { name: 'Cora' });
    const staff = await signUpAndLogin(w.h, 'sam@example.com', { name: 'Sam' });
    await addMember(w.org.id, staff, 'checkin_staff');
    const booking = await paidBooking(w, cora, 1);
    const t = await credential(w, booking.id);
    const scan = () =>
      request(w.h.app)
        .post(`/api/v1/organizations/${w.org.id}/events/${w.event.id}/checkin/scan`)
        .set(bearer(staff))
        .send({ code: t.code });

    const refund = data<{ refund: Refund }>(
      await request(w.h.app)
        .post(`/api/v1/bookings/${booking.id}/refunds`)
        .set(bearer(cora))
        .send({ note: 'Cannot come' })
        .expect(201),
    ).refund;
    expect(data<CheckinResult>(await scan()).result).toBe('cancelled');
    expect((await IssuedTicketModel.findOne({ ticketId: t.ticketId }).lean())!.status).toBe(
      'valid',
    );

    await request(w.h.app)
      .post(`/api/v1/organizations/${w.org.id}/refunds/${refund.id}/reject`)
      .set(bearer(w.owner))
      .send({ reason: 'Outside the policy window' })
      .expect(200);
    expect(data<CheckinResult>(await scan()).result).toBe('accepted');
  });
});

describe('races', () => {
  it('a campaign is sent once under concurrent confirmations', async () => {
    const w = await createCommerceWorld();
    const cora = await signUpAndLogin(w.h, 'cora@example.com', { name: 'Cora' });
    await paidBooking(w, cora, 1);
    await request(w.h.app)
      .put('/api/v1/notifications/preferences')
      .set(bearer(cora))
      .send({ email: { marketing: true } });
    const c = data<Campaign>(
      await request(w.h.app)
        .post(`/api/v1/organizations/${w.org.id}/marketing/campaigns`)
        .set(bearer(w.owner))
        .send({
          name: 'Once',
          subject: 'Hello there',
          body: 'One message only.',
          audience: 'past_customers',
        })
        .expect(201),
    );
    const sends = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(w.h.app)
          .post(`/api/v1/organizations/${w.org.id}/marketing/campaigns/${c.id}/send`)
          .set(bearer(w.owner))
          .send({ confirm: true, expectedRecipients: 1 }),
      ),
    );
    expect(sends.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await CampaignModel.findById(c.id).lean())!.recipientCount).toBe(1);
    await w.h.services.outbox.dispatchDue();
    expect(w.h.mail.sent.filter((m) => m.category === 'marketing_campaign')).toHaveLength(1);
  });

  it('one review per attendee under concurrent submissions', async () => {
    const w = await createCommerceWorld();
    const cora = await signUpAndLogin(w.h, 'cora@example.com', { name: 'Cora' });
    const booking = await paidBooking(w, cora, 1);
    await IssuedTicketModel.updateMany({ bookingId: booking.id }, { $set: { status: 'used' } });
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(w.h.app)
          .post(`/api/v1/events/${w.event.slug}/reviews`)
          .set(bearer(cora))
          .send({ rating: 4, body: 'Great evening with friends.' }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status !== 201).every((r) => code(r) === 'REVIEW_EXISTS')).toBe(
      true,
    );
    expect(await ReviewModel.countDocuments()).toBe(1);
  });

  it('scan, manual check-in and revocation racing on one ticket stay consistent', async () => {
    const w = await createCommerceWorld();
    const cora = await signUpAndLogin(w.h, 'cora@example.com', { name: 'Cora' });
    const staff = await signUpAndLogin(w.h, 'sam@example.com', { name: 'Sam' });
    await addMember(w.org.id, staff, 'checkin_staff');
    const booking = await paidBooking(w, cora, 1);
    const t = await credential(w, booking.id);
    const base = `/api/v1/organizations/${w.org.id}/events/${w.event.id}/checkin`;
    const [scan, manual, revoke] = await Promise.all([
      request(w.h.app).post(`${base}/scan`).set(bearer(staff)).send({ code: t.code }),
      request(w.h.app).post(`${base}/attendees/${t.ticketId}/check-in`).set(bearer(staff)),
      request(w.h.app)
        .post(`/api/v1/organizations/${w.org.id}/issued-tickets/${t.ticketId}/revoke`)
        .set(bearer(w.owner))
        .send({ reason: 'Race test' }),
    ]);
    const admitted = [scan, manual].filter(
      (r) => data<CheckinResult>(r).result === 'accepted',
    ).length;
    const final = (await IssuedTicketModel.findOne({ ticketId: t.ticketId }).lean())!.status;
    if (revoke.status === 200) {
      // Revoked first: nobody got in.
      expect(admitted).toBe(0);
      expect(final).toBe('revoked');
    } else {
      expect(admitted).toBe(1);
      expect(final).toBe('used');
      expect(code(revoke)).toBe('INVALID_TICKET_TRANSITION');
    }
  });
});

describe('authorization sweep (IDOR / mass assignment)', () => {
  it("another customer gets 404 on every per-user resource, and can't escalate their own role", async () => {
    const w = await createCommerceWorld({ eventBody: RULES });
    const cora = await signUpAndLogin(w.h, 'cora@example.com', { name: 'Cora' });
    const mallory = await signUpAndLogin(w.h, 'mallory@example.com', { name: 'Mallory' });
    const booking = await paidBooking(w, cora, 1);
    const t = await credential(w, booking.id);
    await w.h.services.outbox.dispatchDue();
    const notification = (await request(w.h.app).get('/api/v1/notifications').set(bearer(cora)))
      .body as {
      data: { id: string }[];
    };
    const paths = [
      `/api/v1/bookings/${booking.id}`,
      `/api/v1/bookings/${booking.id}/refunds`,
      `/api/v1/bookings/${booking.id}/refund-eligibility`,
      `/api/v1/bookings/${booking.id}/tickets.pdf`,
      `/api/v1/tickets/${t.ticketId}`,
      `/api/v1/tickets/${t.ticketId}/qr`,
      `/api/v1/tickets/${t.ticketId}/pdf`,
    ];
    for (const p of paths) {
      const res = await request(w.h.app).get(p).set(bearer(mallory));
      expect([404], p).toContain(res.status);
    }
    expect(
      (
        await request(w.h.app)
          .post(`/api/v1/notifications/${notification.data[0]!.id}/read`)
          .set(bearer(mallory))
      ).status,
    ).toBe(404);
    expect(
      (
        await request(w.h.app)
          .post(`/api/v1/bookings/${booking.id}/refunds`)
          .set(bearer(mallory))
          .send({})
      ).status,
    ).toBe(404);
    // Organizer APIs of an org Mallory isn't in.
    for (const p of [
      '/bookings',
      '/finance/summary',
      '/studio/dashboard',
      `/events/${w.event.id}/checkin/attendees`,
    ]) {
      expect(
        (await request(w.h.app).get(`/api/v1/organizations/${w.org.id}${p}`).set(bearer(mallory)))
          .status,
        p,
      ).toBe(404);
    }
    // Mass assignment: unknown/privileged fields are rejected by strict schemas.
    const patch = await request(w.h.app)
      .patch('/api/v1/users/me')
      .set(bearer(mallory))
      .send({ name: 'Mallory', platformRole: 'super_admin', status: 'active' });
    expect(patch.status).toBe(400);
    expect((await UserModel.findById(mallory.user.id).lean())!.platformRole).toBe('user');
  });
});
