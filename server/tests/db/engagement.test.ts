import type {
  ApiErrorResponse,
  AppNotification,
  Campaign,
  CampaignPreview,
  CouponPerformance,
  EventAnalytics,
  ModerationReview,
  MyReviewState,
  NotificationPreferences,
  Review,
  ReviewSummary,
} from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuditLogModel } from '../../src/modules/audit/audit-log.model.js';
import { EventDailyStatModel } from '../../src/modules/analytics/analytics.model.js';
import { IssuedTicketModel } from '../../src/modules/digital-tickets/issued-ticket.model.js';
import { CampaignRecipientModel } from '../../src/modules/marketing/marketing.model.js';
import { NotificationModel } from '../../src/modules/notifications/notification.model.js';
import { UserModel } from '../../src/modules/users/user.model.js';

import { bearer, signUpAndLogin, type SignedIn } from './helpers/auth-harness.js';
import {
  createCommerceWorld,
  data,
  freeBooking,
  paidBooking,
  type CommerceWorld,
} from './helpers/commerce-harness.js';
import { useTestDatabase } from './helpers/db.js';
import { addMember } from './helpers/org-harness.js';

useTestDatabase('engagement');

let w: CommerceWorld;
let alice: SignedIn;
let bob: SignedIn;

const api = () => request(w.h.app);
const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const orgUrl = (path: string) => `/api/v1/organizations/${w.org.id}${path}`;

beforeEach(async () => {
  w = await createCommerceWorld();
  alice = await signUpAndLogin(w.h, 'alice@example.com', { name: 'Alice Attendee' });
  bob = await signUpAndLogin(w.h, 'bob@example.com', { name: 'Bob Buyer' });
});

async function checkIn(user: SignedIn) {
  await IssuedTicketModel.updateMany(
    { userId: user.user.id, eventId: w.event.id },
    { $set: { status: 'used', checkedInAt: new Date() } },
  );
}

async function admin(): Promise<SignedIn> {
  return signUpAndLogin(w.h, 'root@example.com', {
    name: 'Root Admin',
    platformRole: 'super_admin',
  });
}

describe('notifications', () => {
  it('creates in-app notifications from real events, once, owner-only', async () => {
    await paidBooking(w, alice, 1);
    await w.h.services.outbox.dispatchDue();
    await w.h.services.outbox.dispatchDue();
    const list = data<AppNotification[]>(
      await api().get('/api/v1/notifications').set(bearer(alice)).expect(200),
    );
    expect(list.map((n) => n.type).sort()).toEqual(['booking_confirmed', 'tickets_issued']);
    expect(await NotificationModel.countDocuments({ userId: alice.user.id })).toBe(2);
    expect(
      data<{ count: number }>(
        await api().get('/api/v1/notifications/unread-count').set(bearer(alice)),
      ).count,
    ).toBe(2);

    // Bob can't read or mark Alice's notifications.
    expect(
      data<AppNotification[]>(await api().get('/api/v1/notifications').set(bearer(bob))),
    ).toEqual([]);
    expect(
      (await api().post(`/api/v1/notifications/${list[0]!.id}/read`).set(bearer(bob))).status,
    ).toBe(404);

    const read = data<AppNotification>(
      await api().post(`/api/v1/notifications/${list[0]!.id}/read`).set(bearer(alice)).expect(200),
    );
    expect(read.read).toBe(true);
    expect(
      data<AppNotification[]>(
        await api().get('/api/v1/notifications?unread=true').set(bearer(alice)),
      ),
    ).toHaveLength(1);
    await api().post('/api/v1/notifications/read-all').set(bearer(alice)).expect(200);
    expect(
      data<{ count: number }>(
        await api().get('/api/v1/notifications/unread-count').set(bearer(alice)),
      ).count,
    ).toBe(0);
  });

  it('defaults marketing off and records consent changes', async () => {
    const prefs = data<NotificationPreferences>(
      await api().get('/api/v1/notifications/preferences').set(bearer(alice)),
    );
    expect(prefs).toEqual({
      email: { marketing: false, reviews: true },
      inApp: { reviews: true },
      marketingConsentAt: null,
    });
    const on = data<NotificationPreferences>(
      await api()
        .put('/api/v1/notifications/preferences')
        .set(bearer(alice))
        .send({ email: { marketing: true } })
        .expect(200),
    );
    expect(on.email.marketing).toBe(true);
    expect(on.marketingConsentAt).not.toBeNull();
    await api()
      .put('/api/v1/notifications/preferences')
      .set(bearer(alice))
      .send({ email: { marketing: false } });
    expect(await AuditLogModel.countDocuments({ action: /^marketing\.consent_/ })).toBe(2);
  });
});

describe('reviews', () => {
  const slug = () => w.event.slug;
  const post = (user: SignedIn, body: Record<string, unknown> = {}) =>
    api()
      .post(`/api/v1/events/${slug()}/reviews`)
      .set(bearer(user))
      .send({ rating: 5, title: 'Loved it', body: 'Fantastic night, great sound.', ...body });

  it('only checked-in attendees can review, once', async () => {
    await paidBooking(w, alice, 1);
    expect(code(await post(alice))).toBe('REVIEW_NOT_ELIGIBLE'); // has a ticket, not checked in
    expect(code(await post(bob))).toBe('REVIEW_NOT_ELIGIBLE'); // no ticket at all
    await checkIn(alice);
    const state = data<MyReviewState>(
      await api().get(`/api/v1/events/${slug()}/reviews/me`).set(bearer(alice)),
    );
    expect(state).toMatchObject({ eligible: true, review: null });
    const created = data<MyReviewState>(await post(alice).expect(201));
    expect(created.review).toMatchObject({ status: 'pending', rating: 5 });
    expect(code(await post(alice))).toBe('REVIEW_EXISTS');
    // Validation
    await paidBooking(w, bob, 1);
    await checkIn(bob);
    expect((await post(bob, { rating: 6 })).status).toBe(400);
    expect((await post(bob, { body: 'short' })).status).toBe(400);
  });

  it('moderation: pending is hidden from the public; publish, hide, reject; reports', async () => {
    await paidBooking(w, alice, 1);
    await checkIn(alice);
    await post(alice).expect(201);
    const publicList = () =>
      api()
        .get(`/api/v1/events/${slug()}/reviews`)
        .then((r) => data<{ items: Review[]; summary: ReviewSummary }>(r));
    expect((await publicList()).items).toEqual([]);

    const root = await admin();
    // Non-admins can't moderate.
    expect((await api().get('/api/v1/admin/reviews').set(bearer(w.owner))).status).toBe(403);
    const queue = data<ModerationReview[]>(
      await api().get('/api/v1/admin/reviews?status=pending').set(bearer(root)).expect(200),
    );
    expect(queue).toHaveLength(1);
    const id = queue[0]!.id;
    await api()
      .post(`/api/v1/admin/reviews/${id}/moderate`)
      .set(bearer(root))
      .send({ status: 'published' })
      .expect(200);
    const pub = await publicList();
    expect(pub.items[0]).toMatchObject({ authorName: 'Alice A.', rating: 5 });
    expect(pub.items[0]).not.toHaveProperty('status');
    expect(pub.summary).toEqual({ average: 5, count: 1, distribution: [0, 0, 0, 0, 1] });
    expect(
      await NotificationModel.countDocuments({ userId: alice.user.id, type: 'review_published' }),
    ).toBe(1);

    // Reports: idempotent per user, never on your own review.
    expect(
      code(
        await api()
          .post(`/api/v1/reviews/${id}/report`)
          .set(bearer(alice))
          .send({ reason: 'spam' }),
      ),
    ).toBe('CANNOT_REPORT_OWN_REVIEW');
    await api()
      .post(`/api/v1/reviews/${id}/report`)
      .set(bearer(bob))
      .send({ reason: 'spam' })
      .expect(200);
    await api()
      .post(`/api/v1/reviews/${id}/report`)
      .set(bearer(bob))
      .send({ reason: 'fake' })
      .expect(200);
    const reported = data<ModerationReview[]>(
      await api().get('/api/v1/admin/reviews?reported=true').set(bearer(root)),
    );
    expect(reported[0]).toMatchObject({ reportCount: 1, reportReasons: ['spam'] });

    await api()
      .post(`/api/v1/admin/reviews/${id}/moderate`)
      .set(bearer(root))
      .send({ status: 'hidden', note: 'Under investigation' })
      .expect(200);
    expect((await publicList()).items).toEqual([]);
    expect(
      code(
        await api()
          .post(`/api/v1/admin/reviews/${id}/moderate`)
          .set(bearer(root))
          .send({ status: 'hidden' }),
      ),
    ).toBe('INVALID_REVIEW_TRANSITION');
    expect(await AuditLogModel.countDocuments({ action: /^review\./ })).toBe(3); // created, published, hidden

    // Organizer sees the hidden review without reviewer emails.
    const org = await api()
      .get(orgUrl(`/events/${w.event.id}/reviews`))
      .set(bearer(w.owner))
      .expect(200);
    const items = data<{ items: ModerationReview[] }>(org).items;
    expect(items[0]).toMatchObject({ status: 'hidden', authorEmail: '' });
  });

  it('post-moderation publishes immediately when configured', async () => {
    w.h.services.reviews.setModerationMode(() => Promise.resolve('post'));
    await paidBooking(w, alice, 1);
    await checkIn(alice);
    expect(data<MyReviewState>(await post(alice).expect(201)).review?.status).toBe('published');
  });
});

describe('analytics', () => {
  const view = (visitorId?: string, headers: Record<string, string> = {}) =>
    api()
      .post(`/api/v1/events/${w.event.slug}/views`)
      .set(headers)
      .send(visitorId ? { visitorId } : {});
  const v1 = '0b6f8f9e-2d7a-4f3a-9c1e-5a1d2b3c4d5e';
  const v2 = '1c7a9e0f-3e8b-4a4b-8d2f-6b2e3c4d5e6f';

  it('dedupes views, counts unique visitors, respects DNT/GPC and stores no identifiers', async () => {
    expect(data<{ counted: boolean }>(await view(v1).expect(202)).counted).toBe(true);
    expect(data<{ counted: boolean }>(await view(v1).expect(202)).counted).toBe(false); // within 30 min
    expect(data<{ counted: boolean }>(await view(v2).expect(202)).counted).toBe(true);
    expect(data<{ counted: boolean }>(await view(undefined, { DNT: '1' })).counted).toBe(false);
    expect(data<{ counted: boolean }>(await view(undefined, { 'Sec-GPC': '1' })).counted).toBe(
      false,
    );
    const stat = (await EventDailyStatModel.findOne({ eventId: w.event.id }).lean())!;
    expect(stat).toMatchObject({ views: 2, uniqueVisitors: 2 });

    // Outside the window the same visitor counts as a view again (not a new unique).
    const later = new Date(Date.now() + 31 * 60_000);
    await w.h.services.analytics.trackView(w.event.slug, `v:${v1}`, later);
    const after = (await EventDailyStatModel.findOne({ eventId: w.event.id }).lean())!;
    expect(after).toMatchObject({ views: 3, uniqueVisitors: 2 });

    const raw = JSON.stringify(
      await (
        await import('../../src/modules/analytics/analytics.model.js')
      ).EventVisitorDayModel.find().lean(),
    );
    expect(raw).not.toContain(v1);
    expect(raw).not.toContain('127.0.0.1');
  });

  it('reports traffic, sales and conversion by permission', async () => {
    await view(v1);
    await view(v2);
    await paidBooking(w, alice, 2);
    const stats = data<EventAnalytics>(
      await api().get(orgUrl('/analytics')).set(bearer(w.owner)).expect(200),
    );
    expect(stats.totals).toMatchObject({
      views: 2,
      uniqueVisitors: 2,
      reservations: 1,
      confirmedBookings: 1,
      ticketsSold: 2,
      conversionRate: 0.5,
    });
    expect(stats.topEvents[0]).toMatchObject({
      eventId: w.event.id,
      views: 2,
      conversionRate: 0.5,
    });
    expect(stats.ticketTypes).toEqual([{ name: w.paid.name, sold: 2 }]);

    const staff = await signUpAndLogin(w.h, 'staff@example.com', { name: 'Sam' });
    await addMember(w.org.id, staff, 'checkin_staff');
    expect((await api().get(orgUrl('/analytics')).set(bearer(staff))).status).toBe(403);
    const finance = await signUpAndLogin(w.h, 'fin@example.com', { name: 'Fin' });
    await addMember(w.org.id, finance, 'finance_manager');
    expect((await api().get(orgUrl('/analytics')).set(bearer(finance))).status).toBe(200);
  });
});

describe('marketing', () => {
  const consent = (user: SignedIn) =>
    api()
      .put('/api/v1/notifications/preferences')
      .set(bearer(user))
      .send({ email: { marketing: true } });

  it('shows coupon performance from real redemptions', async () => {
    const perf = data<CouponPerformance[]>(
      await api().get(orgUrl('/marketing/coupons')).set(bearer(w.owner)).expect(200),
    );
    expect(perf).toEqual([]);
  });

  it('emails only consenting, subscribed customers after preview and explicit confirmation', async () => {
    await paidBooking(w, alice, 1);
    await freeBooking(w, bob, 1);
    const carol = await signUpAndLogin(w.h, 'carol@example.com', { name: 'Carol' });
    await freeBooking(w, carol, 1);
    await consent(alice);
    await consent(carol);
    // Carol unsubscribes from this organizer via a signed link.
    const token = w.h.services.marketing.unsubscribeToken(carol.user.id, w.org.id);
    await api().post('/api/v1/marketing/unsubscribe').send({ token }).expect(200);
    expect(
      code(
        await api()
          .post('/api/v1/marketing/unsubscribe')
          .send({ token: `${token}x` }),
      ),
    ).toBe('INVALID_UNSUBSCRIBE_TOKEN');

    const campaign = data<Campaign>(
      await api()
        .post(orgUrl('/marketing/campaigns'))
        .set(bearer(w.owner))
        .send({
          name: 'Encore',
          subject: '=cmd Encore night',
          body: 'We are back.\n\n<script>alert(1)</script> See you there!',
          audience: 'event_attendees',
          eventId: w.event.id,
        })
        .expect(201),
    );
    const preview = data<CampaignPreview>(
      await api()
        .get(orgUrl(`/marketing/campaigns/${campaign.id}/preview`))
        .set(bearer(w.owner))
        .expect(200),
    );
    expect(preview).toMatchObject({
      eligibleRecipients: 1,
      excludedNoConsent: 1,
      excludedUnsubscribed: 1,
    });
    expect(preview.html).not.toContain('<script>');
    expect(preview.html).toContain('Unsubscribe');

    const send = (body: Record<string, unknown>) =>
      api()
        .post(orgUrl(`/marketing/campaigns/${campaign.id}/send`))
        .set(bearer(w.owner))
        .send(body);
    expect((await send({ expectedRecipients: 1 })).status).toBe(400); // confirm required
    expect(code(await send({ confirm: true, expectedRecipients: 5 }))).toBe('RECIPIENTS_CHANGED');
    const sending = data<Campaign>(
      await send({ confirm: true, expectedRecipients: 1 }).expect(200),
    );
    expect(sending).toMatchObject({ status: 'sending', recipientCount: 1 });
    expect(code(await send({ confirm: true, expectedRecipients: 1 }))).toBe('CAMPAIGN_NOT_DRAFT');

    await w.h.services.outbox.dispatchDue();
    await w.h.services.outbox.dispatchDue();
    const done = data<Campaign>(
      await api()
        .get(orgUrl(`/marketing/campaigns/${campaign.id}`))
        .set(bearer(w.owner)),
    );
    expect(done).toMatchObject({ status: 'sent', sentCount: 1, failedCount: 0, skippedCount: 0 });
    const mails = w.h.mail.sent.filter((m) => m.category === 'marketing_campaign');
    expect(mails.map((m) => m.to)).toEqual(['alice@example.com']);
    expect(mails[0]!.text).toContain('/unsubscribe?token=');
    // Delivery is exactly once even if the batch runs again.
    await w.h.services.marketing.deliverBatch(campaign.id);
    expect(w.h.mail.sent.filter((m) => m.category === 'marketing_campaign')).toHaveLength(1);
  });

  it('skips recipients who withdraw consent after confirmation, and rate-limits sends', async () => {
    await paidBooking(w, alice, 1);
    await consent(alice);
    const create = () =>
      api()
        .post(orgUrl('/marketing/campaigns'))
        .set(bearer(w.owner))
        .send({
          name: 'Promo',
          subject: 'Hello',
          body: 'News for our fans.',
          audience: 'past_customers',
        })
        .then((r) => data<Campaign>(r));
    const c1 = await create();
    await api()
      .post(orgUrl(`/marketing/campaigns/${c1.id}/send`))
      .set(bearer(w.owner))
      .send({ confirm: true, expectedRecipients: 1 })
      .expect(200);
    await api()
      .put('/api/v1/notifications/preferences')
      .set(bearer(alice))
      .send({ email: { marketing: false } });
    await w.h.services.outbox.dispatchDue();
    expect(await CampaignRecipientModel.findOne({ campaignId: c1.id }).lean()).toMatchObject({
      status: 'skipped',
    });

    await consent(alice);
    for (let i = 0; i < 2; i += 1) {
      const c = await create();
      await api()
        .post(orgUrl(`/marketing/campaigns/${c.id}/send`))
        .set(bearer(w.owner))
        .send({ confirm: true, expectedRecipients: 1 })
        .expect(200);
    }
    const c4 = await create();
    expect(
      code(
        await api()
          .post(orgUrl(`/marketing/campaigns/${c4.id}/send`))
          .set(bearer(w.owner))
          .send({ confirm: true, expectedRecipients: 1 }),
      ),
    ).toBe('CAMPAIGN_RATE_LIMITED');
  });

  it('requires marketing.manage', async () => {
    const staff = await signUpAndLogin(w.h, 'staff@example.com', { name: 'Sam' });
    await addMember(w.org.id, staff, 'checkin_staff');
    expect((await api().get(orgUrl('/marketing/campaigns')).set(bearer(staff))).status).toBe(403);
    const manager = await signUpAndLogin(w.h, 'em@example.com', { name: 'Em' });
    await addMember(w.org.id, manager, 'event_manager');
    expect((await api().get(orgUrl('/marketing/campaigns')).set(bearer(manager))).status).toBe(200);
  });
});

describe('reports', () => {
  it('exports CSV per permission with formula protection', async () => {
    await paidBooking(w, alice, 1);
    await UserModel.updateOne({ _id: alice.user.id }, { $set: { name: '@SUM(A1:A9)' } });
    const list = data<{ type: string }[]>(await api().get(orgUrl('/reports')).set(bearer(w.owner)));
    expect(list.map((r) => r.type)).toEqual(['sales', 'attendees', 'checkins', 'coupons']);
    const sales = await api().get(orgUrl('/reports/sales.csv')).set(bearer(w.owner)).expect(200);
    expect(sales.headers['content-disposition']).toMatch(/eventra-sales-/);
    expect(sales.text).toContain("'@SUM(A1:A9)");
    expect(sales.text).toContain(',499,'); // total in rupees, numeric

    const staff = await signUpAndLogin(w.h, 'staff@example.com', { name: 'Sam' });
    await addMember(w.org.id, staff, 'checkin_staff');
    const staffList = data<{ type: string }[]>(
      await api().get(orgUrl('/reports')).set(bearer(staff)),
    );
    expect(staffList.map((r) => r.type)).toEqual(['attendees', 'checkins']);
    expect((await api().get(orgUrl('/reports/sales.csv')).set(bearer(staff))).status).toBe(403);
    const attendees = await api()
      .get(orgUrl('/reports/attendees.csv'))
      .set(bearer(staff))
      .expect(200);
    expect(attendees.text).toContain('TKT-');
  });
});
