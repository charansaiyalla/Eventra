import type {
  AdminAuditEntry,
  AdminDashboard,
  AdminEventDetail,
  AdminOrganizationDetail,
  AdminUserDetail,
  AdminUserRow,
  ApiErrorResponse,
  Plan,
  PlatformSettings,
  ReconciliationExceptions,
} from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuditLogModel } from '../../src/modules/audit/audit-log.model.js';
import { SessionModel } from '../../src/modules/auth/session.model.js';
import { EventModel } from '../../src/modules/events/event.model.js';
import { OrganizationModel } from '../../src/modules/organizations/organization.model.js';
import { PaymentModel } from '../../src/modules/payments/payment.model.js';
import { UserModel } from '../../src/modules/users/user.model.js';

import { bearer, signUpAndLogin, type SignedIn } from './helpers/auth-harness.js';
import {
  createCommerceWorld,
  data,
  paidBooking,
  type CommerceWorld,
} from './helpers/commerce-harness.js';
import { useTestDatabase } from './helpers/db.js';
import { completeEventBody, createCategory } from './helpers/event-harness.js';

useTestDatabase('admin');

let w: CommerceWorld;
let root: SignedIn;
let alice: SignedIn;

const api = () => request(w.h.app);
const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;

beforeEach(async () => {
  w = await createCommerceWorld();
  root = await signUpAndLogin(w.h, 'root@example.com', {
    name: 'Root Admin',
    platformRole: 'super_admin',
  });
  alice = await signUpAndLogin(w.h, 'alice@example.com', { name: 'Alice Attendee' });
});

const settingsPatch = (body: Record<string, unknown>) =>
  api().patch('/api/v1/admin/settings').set(bearer(root)).send(body).expect(200);

describe('access', () => {
  it('is super-admin only and re-checks the role from the database', async () => {
    expect((await api().get('/api/v1/admin/dashboard').set(bearer(alice))).status).toBe(403);
    expect((await api().get('/api/v1/admin/dashboard')).status).toBe(401);
    const dash = data<AdminDashboard>(
      await api().get('/api/v1/admin/dashboard').set(bearer(root)).expect(200),
    );
    expect(dash.users.total).toBeGreaterThanOrEqual(3);
    expect(dash.events.published).toBe(1);
    expect(dash.queues).toMatchObject({ pendingVerifications: 0, paymentExceptions: 0 });
    // Demoted in the database: the next request is refused even with the same token.
    await UserModel.updateOne({ _id: root.user.id }, { $set: { platformRole: 'user' } });
    expect((await api().get('/api/v1/admin/dashboard').set(bearer(root))).status).toBe(403);
  });
});

describe('users', () => {
  it('searches without exposing secrets; suspends with a reason and ends sessions', async () => {
    const list = await api().get('/api/v1/admin/users?q=alice').set(bearer(root)).expect(200);
    const rows = data<AdminUserRow[]>(list);
    expect(rows.map((r) => r.email)).toEqual(['alice@example.com']);
    expect(JSON.stringify(list.body)).not.toMatch(/passwordHash|googleId|refresh/i);

    expect(
      (await api().post(`/api/v1/admin/users/${alice.user.id}/suspend`).set(bearer(root)).send({}))
        .status,
    ).toBe(400);
    const suspended = data<AdminUserDetail>(
      await api()
        .post(`/api/v1/admin/users/${alice.user.id}/suspend`)
        .set(bearer(root))
        .send({ reason: 'Chargeback fraud' })
        .expect(200),
    );
    expect(suspended).toMatchObject({
      status: 'suspended',
      suspensionReason: 'Chargeback fraud',
      activeSessions: 0,
    });
    expect(await SessionModel.countDocuments({ userId: alice.user.id, revokedAt: null })).toBe(0);
    expect(code(await api().get('/api/v1/tickets').set(bearer(alice)))).toBe('SESSION_REVOKED');
    await api()
      .post(`/api/v1/admin/users/${alice.user.id}/reactivate`)
      .set(bearer(root))
      .send({ reason: 'Resolved with bank' })
      .expect(200);
    expect(await AuditLogModel.countDocuments({ action: /^admin\.user_/ })).toBe(2);
  });

  it('protects the last super admin and never acts on yourself', async () => {
    expect(
      code(
        await api()
          .post(`/api/v1/admin/users/${root.user.id}/suspend`)
          .set(bearer(root))
          .send({ reason: 'oops' }),
      ),
    ).toBe('CANNOT_TARGET_SELF');
    const second = await signUpAndLogin(w.h, 'ops@example.com', {
      name: 'Ops',
      platformRole: 'super_admin',
    });
    // Second admin demotes the first: allowed (one remains)...
    await api()
      .post(`/api/v1/admin/users/${root.user.id}/platform-role`)
      .set(bearer(second))
      .send({ role: 'user', reason: 'Rotation' })
      .expect(200);
    // ...a third admin can't remove the last one.
    const promoted = await signUpAndLogin(w.h, 'new@example.com', { name: 'New' });
    await api()
      .post(`/api/v1/admin/users/${promoted.user.id}/platform-role`)
      .set(bearer(second))
      .send({ role: 'super_admin', reason: 'On-call' })
      .expect(200);
    await api()
      .post(`/api/v1/admin/users/${second.user.id}/platform-role`)
      .set(bearer(promoted))
      .send({ role: 'user', reason: 'Rotation' })
      .expect(200);
    expect(
      code(
        await api()
          .post(`/api/v1/admin/users/${promoted.user.id}/suspend`)
          .set(bearer(promoted))
          .send({ reason: 'x x x' }),
      ),
    ).toBe('CANNOT_TARGET_SELF');
    const admins = data<AdminUserRow[]>(
      await api().get('/api/v1/admin/admins').set(bearer(promoted)),
    );
    expect(admins.map((a) => a.email)).toEqual(['new@example.com']);
    // Directly test the guard: last active admin can't be suspended by anyone.
    await expect(
      w.h.services.admin.suspendUser(alice.user.id, promoted.user.id, 'test reason', {
        ipAddress: null,
        requestId: 'r',
        device: { browser: null, os: null, deviceType: 'unknown', label: '' } as never,
      }),
    ).rejects.toMatchObject({ code: 'LAST_SUPER_ADMIN' });
  });
});

describe('organizations', () => {
  it('verifies, requests information and suspends with audit', async () => {
    await OrganizationModel.updateOne(
      { _id: w.org.id },
      { $set: { 'verification.status': 'pending', 'verification.submittedAt': new Date() } },
    );
    const url = `/api/v1/admin/organizations/${w.org.id}/verification`;
    const info = data<AdminOrganizationDetail>(
      await api()
        .post(url)
        .set(bearer(root))
        .send({ decision: 'request_info', message: 'Upload GST certificate' })
        .expect(200),
    );
    expect(info.verification).toMatchObject({
      status: 'rejected',
      rejectionReason: 'More information needed: Upload GST certificate',
    });
    expect(code(await api().post(url).set(bearer(root)).send({ decision: 'approve' }))).toBe(
      'INVALID_STATUS_TRANSITION',
    );
    await OrganizationModel.updateOne(
      { _id: w.org.id },
      { $set: { 'verification.status': 'pending' } },
    );
    const approved = data<AdminOrganizationDetail>(
      await api().post(url).set(bearer(root)).send({ decision: 'approve' }).expect(200),
    );
    expect(approved.verification.status).toBe('verified');

    const suspended = data<AdminOrganizationDetail>(
      await api()
        .post(`/api/v1/admin/organizations/${w.org.id}/suspension`)
        .set(bearer(root))
        .send({ status: 'suspended', reason: 'Policy violation' })
        .expect(200),
    );
    expect(suspended.status).toBe('suspended');
    expect(suspended.owner?.email).toBe('owner@example.com');
    const log = data<AdminAuditEntry[]>(
      await api()
        .get(`/api/v1/admin/audit-logs?organizationId=${w.org.id}&action=organization.`)
        .set(bearer(root)),
    );
    expect(log.map((e) => e.action)).toEqual(
      expect.arrayContaining([
        'organization.verification_info_requested',
        'organization.verification_reviewed',
        'organization.suspended',
      ]),
    );
  });
});

describe('event moderation', () => {
  it('suspends an event everywhere public and restores it', async () => {
    const url = `/api/v1/admin/moderation/events/${w.event.id}/actions`;
    expect((await api().post(url).set(bearer(root)).send({ action: 'suspend' })).status).toBe(400);
    await api()
      .post(url)
      .set(bearer(root))
      .send({ action: 'suspend', note: 'Reported as scam' })
      .expect(200);
    expect((await api().get(`/api/v1/events/${w.event.slug}`)).status).toBe(404);
    const reserve = await api()
      .post('/api/v1/reservations')
      .set(bearer(alice))
      .send({ items: [{ ticketTypeId: w.paid.id, quantity: 1 }] });
    expect(reserve.status).toBe(409);
    // Unpublishing with sold tickets is refused; suspension stays the tool.
    await EventModel.updateOne({ _id: w.event.id }, { $set: { 'stats.ticketsSold': 2 } });
    expect(
      code(await api().post(url).set(bearer(root)).send({ action: 'unpublish', note: 'x x x' })),
    ).toBe('INVALID_MODERATION_ACTION');
    const restored = data<AdminEventDetail>(
      await api().post(url).set(bearer(root)).send({ action: 'restore' }).expect(200),
    );
    expect(restored.suspended).toBe(false);
    expect(
      restored.history.map((h) => h.action).filter((a) => a.startsWith('event.moderation')),
    ).toEqual(['event.moderation.restore', 'event.moderation.suspend']);
    await api().get(`/api/v1/events/${w.event.slug}`).expect(200);
  });

  it('collects reports from users, once per user', async () => {
    const report = () =>
      api()
        .post(`/api/v1/events/${w.event.slug}/report`)
        .set(bearer(alice))
        .send({ reason: 'scam', details: 'Fake artist' });
    await report().expect(200);
    await report().expect(200);
    const detail = data<AdminEventDetail>(
      await api().get(`/api/v1/admin/moderation/events/${w.event.id}`).set(bearer(root)),
    );
    expect(detail).toMatchObject({ reportCount: 1 });
    expect(detail.reports[0]).toMatchObject({ reason: 'scam', reporterEmail: 'alice@example.com' });
  });

  it('pre-publish policy: events need approval before they can be published', async () => {
    await settingsPatch({ eventModeration: 'pre_publish' });
    const categoryId = (await createCategory(w.h, 'Theatre')).id;
    const event = data<{ id: string }>(
      await api()
        .post(`/api/v1/organizations/${w.org.id}/events`)
        .set(bearer(w.owner))
        .send(completeEventBody(categoryId, 9))
        .expect(201),
    );
    const { addTicketType } = await import('./helpers/event-harness.js');
    await addTicketType(w.h, w.owner, w.org.id, event.id, { price: 10_000, capacity: 5 });
    const publish = () =>
      api()
        .post(`/api/v1/organizations/${w.org.id}/events/${event.id}/publish`)
        .set(bearer(w.owner))
        .send({});
    expect((await publish()).status).toBe(400);
    await api()
      .post(`/api/v1/organizations/${w.org.id}/events/${event.id}/submit-review`)
      .set(bearer(w.owner))
      .expect(200);
    await api()
      .post(`/api/v1/admin/moderation/events/${event.id}/actions`)
      .set(bearer(root))
      .send({ action: 'approve' })
      .expect(200);
    await publish().expect(200);
  });
});

describe('plans and subscriptions', () => {
  it('enforces plan limits in the backend; no billing is claimed', async () => {
    const plan = data<Plan>(
      await api()
        .post('/api/v1/admin/plans')
        .set(bearer(root))
        .send({
          key: 'starter',
          name: 'Starter',
          monthlyPrice: 99_900,
          limits: { maxPublishedEvents: 1, maxTeamMembers: 1, maxCampaignsPerMonth: 0 },
        })
        .expect(201),
    );
    await api()
      .put(`/api/v1/admin/organizations/${w.org.id}/subscription`)
      .set(bearer(root))
      .send({ planId: plan.id, status: 'active' })
      .expect(200);
    const ent = await api()
      .get(`/api/v1/organizations/${w.org.id}/entitlements`)
      .set(bearer(w.owner))
      .expect(200);
    expect(data<{ usage: Record<string, number> }>(ent).usage).toMatchObject({
      maxPublishedEvents: 1,
      maxTeamMembers: 1,
    });

    // Team limit reached (owner = 1 member).
    const invite = await api()
      .get(`/api/v1/organizations/${w.org.id}/roles`)
      .set(bearer(w.owner))
      .then((r) => (r.body as { data: { id: string; key: string | null }[] }).data);
    const roleId = invite.find((r) => r.key === 'checkin_staff')!.id;
    expect(
      code(
        await api()
          .post(`/api/v1/organizations/${w.org.id}/invitations`)
          .set(bearer(w.owner))
          .send({ email: 'staff@example.com', roleId }),
      ),
    ).toBe('PLAN_LIMIT_REACHED');

    // A trial requires an end date; the sweep expires it (back to default limits).
    expect(
      code(
        await api()
          .put(`/api/v1/admin/organizations/${w.org.id}/subscription`)
          .set(bearer(root))
          .send({ planId: plan.id, status: 'trial' }),
      ),
    ).toBe('TRIAL_END_REQUIRED');
    await api()
      .put(`/api/v1/admin/organizations/${w.org.id}/subscription`)
      .set(bearer(root))
      .send({
        planId: plan.id,
        status: 'trial',
        trialEndsAt: new Date(Date.now() - 1000).toISOString(),
      })
      .expect(200);
    expect(await w.h.services.plans.sweep()).toMatchObject({ expired: 1 });
    const after = data<{ status: string; limits: Record<string, number | null> }>(
      await api().get(`/api/v1/organizations/${w.org.id}/entitlements`).set(bearer(w.owner)),
    );
    expect(after).toMatchObject({ status: 'expired', limits: { maxTeamMembers: null } });
  });
});

describe('platform settings', () => {
  it('maintenance mode blocks writes for everyone except admin and auth', async () => {
    await settingsPatch({ maintenanceMode: true, maintenanceMessage: 'Back at 6 pm' });
    const res = await api()
      .post('/api/v1/reservations')
      .set(bearer(alice))
      .send({ items: [{ ticketTypeId: w.paid.id, quantity: 1 }] });
    expect(res.status).toBe(503);
    expect((res.body as ApiErrorResponse).message).toBe('Back at 6 pm');
    await api().get(`/api/v1/events/${w.event.slug}`).expect(200); // reads still work
    const status = await api().get('/api/v1/platform/status').expect(200);
    expect(data<{ maintenanceMode: boolean }>(status).maintenanceMode).toBe(true);
    await settingsPatch({ maintenanceMode: false });
  });

  it('closes registration and switches features; changes are audited', async () => {
    await settingsPatch({ registrationOpen: false, features: { reviews: false } });
    const reg = await api()
      .post('/api/v1/auth/register')
      .set({ Origin: 'http://localhost:5173', 'X-Requested-With': 'XMLHttpRequest' })
      .send({
        name: 'New Person',
        email: 'new@example.com',
        password: 'correct-Horse-battery-9',
        confirmPassword: 'correct-Horse-battery-9',
        acceptTerms: true,
      });
    expect(code(reg)).toBe('REGISTRATION_CLOSED');
    const settings = data<PlatformSettings>(
      await api().get('/api/v1/admin/settings').set(bearer(root)),
    );
    expect(settings).toMatchObject({
      registrationOpen: false,
      features: { reviews: false, campaigns: true },
    });
    const audit = await AuditLogModel.findOne({ action: 'platform.settings_updated' }).lean();
    expect(audit?.metadata).toMatchObject({ changed: ['registrationOpen', 'features'] });
  });
});

describe('oversight and audit', () => {
  it('lists bookings, payments and exceptions read-only', async () => {
    await paidBooking(w, alice, 1);
    await PaymentModel.updateOne(
      {},
      { $set: { needsReview: true, reviewReason: 'paid after sell-out' } },
    );
    const ex = data<ReconciliationExceptions>(
      await api().get('/api/v1/admin/oversight/exceptions').set(bearer(root)),
    );
    expect(ex.paymentsNeedingReview).toHaveLength(1);
    for (const path of ['bookings', 'payments', 'refunds', 'tickets', 'checkins']) {
      await api().get(`/api/v1/admin/oversight/${path}`).set(bearer(root)).expect(200);
      expect((await api().post(`/api/v1/admin/oversight/${path}`).set(bearer(root))).status).toBe(
        404,
      );
    }
  });

  it('audit entries are immutable', async () => {
    await expect(AuditLogModel.updateMany({}, { $set: { action: 'x' } })).rejects.toThrow(
      /immutable/,
    );
    await expect(AuditLogModel.deleteMany({})).rejects.toThrow(/immutable/);
  });
});
