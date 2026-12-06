import type {
  AdminAuditEntry,
  AppNotification,
  AttendeeRow,
  Campaign,
  CampaignPreview,
  CheckinResult,
  EventAnalytics,
  FinanceSummary,
  IssuedTicket,
  ModerationReview,
  MyReviewState,
  StudioDashboard,
  TicketQrPresentation,
} from '@eventra/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { IssuedTicketModel } from '../../src/modules/digital-tickets/issued-ticket.model.js';

import { bearer, signUpAndLogin } from './helpers/auth-harness.js';
import {
  createCommerceWorld,
  data,
  paidBooking,
  settleRefunds,
} from './helpers/commerce-harness.js';
import { useTestDatabase } from './helpers/db.js';
import { addMember, createOrganization } from './helpers/org-harness.js';

useTestDatabase('acceptance_phase67');

/**
 * Phase 6–7 acceptance (Modules 20–24): one continuous journey through the
 * real HTTP API and database, then the critical failure cases.
 */
describe('phase 6–7 acceptance', () => {
  it('runs the full ticket → door → studio → engagement → admin lifecycle', async () => {
    // 1–4. Organizer, organization, event with paid + free tickets, published (harness).
    const w = await createCommerceWorld();
    const api = () => request(w.h.app);
    const org = (p: string) => `/api/v1/organizations/${w.org.id}${p}`;
    const root = await signUpAndLogin(w.h, 'root@example.com', {
      name: 'Root',
      platformRole: 'super_admin',
    });
    const customer = await signUpAndLogin(w.h, 'cora@example.com', { name: 'Cora Customer' });
    const staff = await signUpAndLogin(w.h, 'sam@example.com', { name: 'Sam Scanner' });
    await addMember(w.org.id, staff, 'checkin_staff');

    // 5. A visitor opens the event page (analytics beacon).
    await api()
      .post(`/api/v1/events/${w.event.slug}/views`)
      .send({ visitorId: '7d0a5f0e-1b2c-4d3e-8f90-112233445566' })
      .expect(202);

    // 6–8. Reserve → book → Razorpay captured payment verified.
    const booking = await paidBooking(w, customer, 2);

    // 9. Two tickets issued in the confirmation transaction.
    const tickets = data<IssuedTicket[]>(
      await api().get('/api/v1/tickets').set(bearer(customer)).expect(200),
    );
    expect(tickets).toHaveLength(2);
    expect(tickets.every((t) => t.status === 'valid' && t.bookingId === booking.id)).toBe(true);

    // 10–11. Outbox delivers the ticket email once and creates in-app notifications.
    await w.h.services.outbox.dispatchDue();
    await w.h.services.outbox.dispatchDue();
    expect(w.h.mail.sent.filter((m) => m.category === 'tickets_issued')).toHaveLength(1);
    const notes = data<AppNotification[]>(
      await api().get('/api/v1/notifications').set(bearer(customer)),
    );
    expect(notes.map((n) => n.type)).toEqual(
      expect.arrayContaining(['booking_confirmed', 'tickets_issued']),
    );

    // 12–13. QR presentation and PDF for the owner.
    const qr = data<TicketQrPresentation>(
      await api()
        .get(`/api/v1/tickets/${tickets[0]!.ticketId}/qr`)
        .set(bearer(customer))
        .expect(200),
    );
    expect(qr.qrDataUrl).toMatch(/^data:image\/svg\+xml;base64,/);
    const pdf = await api()
      .get(`/api/v1/bookings/${booking.id}/tickets.pdf`)
      .set(bearer(customer))
      .expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');

    // 14–16. Door: accept once, then already used.
    const stored = await IssuedTicketModel.find({ bookingId: booking.id })
      .select('+credentialNonce')
      .sort({ sequence: 1 })
      .lean();
    const credential = (i: number) =>
      w.h.services.issuedTickets.credentialFor(stored[i]!.credentialNonce);
    const scan = (code: string) =>
      api()
        .post(org(`/events/${w.event.id}/checkin/scan`))
        .set(bearer(staff))
        .send({ code });
    expect(data<CheckinResult>(await scan(credential(0)).expect(200)).result).toBe('accepted');
    expect(data<CheckinResult>(await scan(credential(0))).result).toBe('already_used');

    // 17. Attendee list reflects the check-in.
    const inside = data<AttendeeRow[]>(
      await api()
        .get(org(`/events/${w.event.id}/checkin/attendees?filter=checked_in`))
        .set(bearer(staff)),
    );
    expect(inside).toHaveLength(1);

    // 18–20. Studio dashboard, finance (integer paise), CSV ledger.
    const dash = data<StudioDashboard>(
      await api().get(org('/studio/dashboard')).set(bearer(w.owner)).expect(200),
    );
    expect(dash.revenue?.capturedLast30Days).toBe(99_800);
    const fin = data<FinanceSummary>(
      await api().get(org('/finance/summary')).set(bearer(w.owner)).expect(200),
    );
    expect(fin).toMatchObject({ grossSales: 99_800, captured: 99_800, refunded: 0, net: 99_800 });
    const csv = await api().get(org('/finance/ledger.csv')).set(bearer(w.owner)).expect(200);
    expect(csv.text).toContain(booking.reference);

    // 21. Analytics: 1 unique visitor, 1 booking → 100% conversion.
    const stats = data<EventAnalytics>(
      await api().get(org('/analytics')).set(bearer(w.owner)).expect(200),
    );
    expect(stats.totals).toMatchObject({
      uniqueVisitors: 1,
      confirmedBookings: 1,
      conversionRate: 1,
    });

    // 22–23. Verified review (checked in) → admin publishes it.
    const review = data<MyReviewState>(
      await api()
        .post(`/api/v1/events/${w.event.slug}/reviews`)
        .set(bearer(customer))
        .send({ rating: 5, body: 'Superb night, great organisation.' })
        .expect(201),
    );
    await api()
      .post(`/api/v1/admin/reviews/${review.review!.id}/moderate`)
      .set(bearer(root))
      .send({ status: 'published' })
      .expect(200);
    const queue = data<ModerationReview[]>(
      await api().get('/api/v1/admin/reviews?status=published').set(bearer(root)),
    );
    expect(queue).toHaveLength(1);

    // 24. Consent-based campaign: preview → confirmed send → delivered once.
    await api()
      .put('/api/v1/notifications/preferences')
      .set(bearer(customer))
      .send({ email: { marketing: true } });
    const campaign = data<Campaign>(
      await api()
        .post(org('/marketing/campaigns'))
        .set(bearer(w.owner))
        .send({
          name: 'Thanks',
          subject: 'Thanks for coming',
          body: 'See you at the next one!',
          audience: 'event_attendees',
          eventId: w.event.id,
        })
        .expect(201),
    );
    const preview = data<CampaignPreview>(
      await api()
        .get(org(`/marketing/campaigns/${campaign.id}/preview`))
        .set(bearer(w.owner)),
    );
    await api()
      .post(org(`/marketing/campaigns/${campaign.id}/send`))
      .set(bearer(w.owner))
      .send({ confirm: true, expectedRecipients: preview.eligibleRecipients })
      .expect(200);
    await w.h.services.outbox.dispatchDue();
    expect(
      w.h.mail.sent.filter((m) => m.category === 'marketing_campaign').map((m) => m.to),
    ).toEqual(['cora@example.com']);

    // 25. Super admin suspends the event: gone from public pages; everything is in the audit log.
    await api()
      .post(`/api/v1/admin/moderation/events/${w.event.id}/actions`)
      .set(bearer(root))
      .send({ action: 'suspend', note: 'Acceptance check' })
      .expect(200);
    expect((await api().get(`/api/v1/events/${w.event.slug}`)).status).toBe(404);
    for (const action of [
      'tickets.issued',
      'payment.captured',
      'review.published',
      'campaign.sent',
      'event.moderation.suspend',
    ]) {
      const entries = data<AdminAuditEntry[]>(
        await api().get(`/api/v1/admin/audit-logs?action=${action}`).set(bearer(root)).expect(200),
      );
      expect(entries.length, action).toBeGreaterThan(0);
    }
  });

  it('holds the critical failure cases', async () => {
    const w = await createCommerceWorld({
      eventBody: {
        policies: {
          refundRules: {
            allowCancellation: true,
            requiresApproval: false,
            tiers: [{ hoursBeforeStart: 24, refundBps: 10_000 }],
          },
        },
      },
    });
    const api = () => request(w.h.app);
    const org = (p: string) => `/api/v1/organizations/${w.org.id}${p}`;
    const customer = await signUpAndLogin(w.h, 'cora@example.com', { name: 'Cora' });
    const staff = await signUpAndLogin(w.h, 'sam@example.com', { name: 'Sam' });
    await addMember(w.org.id, staff, 'checkin_staff');
    const root = await signUpAndLogin(w.h, 'root@example.com', {
      name: 'Root',
      platformRole: 'super_admin',
    });
    const booking = await paidBooking(w, customer, 2);
    const stored = await IssuedTicketModel.find({ bookingId: booking.id })
      .select('+credentialNonce')
      .sort({ sequence: 1 })
      .lean();
    const cred = (i: number) =>
      w.h.services.issuedTickets.credentialFor(stored[i]!.credentialNonce);
    const scan = (user: typeof staff, code: string, orgId = w.org.id, eventId = w.event.id) =>
      api()
        .post(`/api/v1/organizations/${orgId}/events/${eventId}/checkin/scan`)
        .set(bearer(user))
        .send({ code });

    // Forged credential → invalid; nothing consumed.
    expect(data<CheckinResult>(await scan(staff, 'EVT1.' + 'Z'.repeat(43))).result).toBe('invalid');

    // Concurrent scans of one code → exactly one admission.
    const results = await Promise.all(Array.from({ length: 8 }, () => scan(staff, cred(0))));
    expect(results.filter((r) => data<CheckinResult>(r).result === 'accepted')).toHaveLength(1);

    // Another organization can't use or probe our tickets.
    const rival = await signUpAndLogin(w.h, 'rival@example.com', { name: 'Rival' });
    const rivalOrg = await createOrganization(w.h, rival, { name: 'Rival Collective' });
    expect((await scan(rival, cred(1), rivalOrg.id, w.event.id)).status).toBe(404);

    // Customers and check-in staff can't read finance; customers can't read other people's tickets.
    expect((await api().get(org('/finance/summary')).set(bearer(staff))).status).toBe(403);
    expect((await api().get(org('/finance/summary')).set(bearer(customer))).status).toBe(404);
    expect(
      (await api().get(`/api/v1/tickets/${stored[1]!.ticketId}`).set(bearer(staff))).status,
    ).toBe(404);

    // Full refund voids the unused ticket; the door then reports "refunded".
    await api()
      .post(org(`/bookings/${booking.id}/refunds`))
      .set(bearer(w.owner))
      .send({})
      .expect(201);
    await settleRefunds(w);
    expect(data<CheckinResult>(await scan(staff, cred(1))).result).toBe('refunded');

    // Maintenance mode refuses writes but not reads; admin turns it off.
    await api()
      .patch('/api/v1/admin/settings')
      .set(bearer(root))
      .send({ maintenanceMode: true })
      .expect(200);
    expect(
      (
        await api()
          .post('/api/v1/reservations')
          .set(bearer(customer))
          .send({ items: [{ ticketTypeId: w.paid.id, quantity: 1 }] })
      ).status,
    ).toBe(503);
    await api().get('/api/v1/tickets').set(bearer(customer)).expect(200);
    await api()
      .patch('/api/v1/admin/settings')
      .set(bearer(root))
      .send({ maintenanceMode: false })
      .expect(200);

    // A non-admin can't reach admin APIs.
    expect((await api().get('/api/v1/admin/users').set(bearer(w.owner))).status).toBe(403);
  });
});
