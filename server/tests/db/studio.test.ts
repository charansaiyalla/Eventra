import type {
  FinanceSummary,
  LedgerEntry,
  StudioBookingDetail,
  StudioBookingRow,
  StudioDashboard,
  StudioEventSummary,
  CheckinOverviewEvent,
} from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { BookingModel } from '../../src/modules/bookings/booking.model.js';
import { IssuedTicketModel } from '../../src/modules/digital-tickets/issued-ticket.model.js';
import { FinanceService } from '../../src/modules/studio/finance.service.js';
import { PaymentModel } from '../../src/modules/payments/payment.model.js';
import { UserModel } from '../../src/modules/users/user.model.js';

import { bearer, signUpAndLogin, type SignedIn } from './helpers/auth-harness.js';
import {
  createCommerceWorld,
  data,
  freeBooking,
  paidBooking,
  settleRefunds,
  type CommerceWorld,
} from './helpers/commerce-harness.js';
import { useTestDatabase } from './helpers/db.js';
import { addMember, createOrganization } from './helpers/org-harness.js';

useTestDatabase('studio');

let w: CommerceWorld;
let alice: SignedIn;
let bob: SignedIn;

const api = () => request(w.h.app);
const orgUrl = (path: string) => `/api/v1/organizations/${w.org.id}${path}`;

beforeEach(async () => {
  w = await createCommerceWorld();
  alice = await signUpAndLogin(w.h, 'alice@example.com', { name: 'Alice Attendee' });
  bob = await signUpAndLogin(w.h, 'bob@example.com', { name: 'Bob Buyer' });
});

async function member(role: 'event_manager' | 'finance_manager' | 'checkin_staff') {
  const user = await signUpAndLogin(w.h, `${role}@example.com`, { name: role });
  await addMember(w.org.id, user, role);
  return user;
}

describe('dashboard', () => {
  it('shows real metrics, with sales and revenue only for permitted roles', async () => {
    await paidBooking(w, alice, 2); // ₹998
    await freeBooking(w, bob, 1);
    const owner = data<StudioDashboard>(
      await api().get(orgUrl('/studio/dashboard')).set(bearer(w.owner)).expect(200),
    );
    expect(owner.events.counts.published).toBe(1);
    expect(owner.events.upcoming[0]).toMatchObject({ id: w.event.id, sold: 3, capacity: 40 });
    expect(owner.sales).toMatchObject({
      bookingsLast30Days: 2,
      ticketsSoldLast30Days: 3,
      ticketsSoldAllTime: 3,
    });
    expect(owner.revenue).toMatchObject({
      capturedLast30Days: 99_800,
      refundedLast30Days: 0,
      netLast30Days: 99_800,
    });
    expect(owner.revenue!.dailyCaptured.length).toBeGreaterThanOrEqual(30);
    expect(owner.revenue!.dailyCaptured.reduce((s, d) => s + d.value, 0)).toBe(99_800);

    // Check-in staff: events only.
    const staff = await member('checkin_staff');
    const limited = data<StudioDashboard>(
      await api().get(orgUrl('/studio/dashboard')).set(bearer(staff)).expect(200),
    );
    expect(limited.sales).toBeNull();
    expect(limited.revenue).toBeNull();

    // Event manager: sales but no revenue.
    const manager = await member('event_manager');
    const mid = data<StudioDashboard>(
      await api().get(orgUrl('/studio/dashboard')).set(bearer(manager)).expect(200),
    );
    expect(mid.sales).not.toBeNull();
    expect(mid.revenue).toBeNull();

    // Not a member: nothing.
    expect((await api().get(orgUrl('/studio/dashboard')).set(bearer(alice))).status).toBe(404);
  });

  it('summarizes event operations', async () => {
    await paidBooking(w, alice, 2);
    const summary = data<StudioEventSummary>(
      await api()
        .get(orgUrl(`/studio/events/${w.event.id}/summary`))
        .set(bearer(w.owner))
        .expect(200),
    );
    expect(summary.ticketTypes.find((t) => t.id === w.paid.id)).toMatchObject({
      sold: 2,
      capacity: 20,
      available: 18,
    });
    expect(summary).toMatchObject({
      ticketsIssued: 2,
      checkedIn: 0,
      bookings: { confirmed: 1 },
      revenue: { captured: 99_800, refunded: 0, net: 99_800 },
    });
    const overview = data<CheckinOverviewEvent[]>(
      await api().get(orgUrl('/studio/checkin-overview')).set(bearer(w.owner)).expect(200),
    );
    expect(overview[0]).toMatchObject({ id: w.event.id, admissible: 2, checkedIn: 0 });
  });
});

describe('bookings', () => {
  it('lists with filters and search, and shows detail', async () => {
    const a = await paidBooking(w, alice, 2);
    await freeBooking(w, bob, 1);
    const all = data<StudioBookingRow[]>(
      await api().get(orgUrl('/bookings')).set(bearer(w.owner)).expect(200),
    );
    expect(all).toHaveLength(2);
    const byEmail = data<StudioBookingRow[]>(
      await api().get(orgUrl('/bookings?q=alice@')).set(bearer(w.owner)),
    );
    expect(byEmail.map((b) => b.id)).toEqual([a.id]);
    const byRef = data<StudioBookingRow[]>(
      await api()
        .get(orgUrl(`/bookings?q=${a.reference}`))
        .set(bearer(w.owner)),
    );
    expect(byRef).toHaveLength(1);
    const free = data<StudioBookingRow[]>(
      await api().get(orgUrl('/bookings?paymentStatus=not_required')).set(bearer(w.owner)),
    );
    expect(free.map((b) => b.customer.name)).toEqual(['Bob Buyer']);

    const detail = data<StudioBookingDetail>(
      await api()
        .get(orgUrl(`/bookings/${a.id}`))
        .set(bearer(w.owner))
        .expect(200),
    );
    expect(detail).toMatchObject({
      reference: a.reference,
      customer: { name: 'Alice Attendee', email: 'alice@example.com' },
      pricing: { total: 99_800 },
    });
    expect(detail.payments).toHaveLength(1);
    expect(detail.payments[0]).toMatchObject({ status: 'captured', amount: 99_800 });
    expect(detail.tickets).toHaveLength(2);
  });

  it('is tenant-scoped and permission-protected', async () => {
    const a = await paidBooking(w, alice, 1);
    const rival = await signUpAndLogin(w.h, 'rival@example.com', { name: 'Rita Rival' });
    const rivalOrg = await createOrganization(w.h, rival, { name: 'Rival Collective' });
    expect(
      (await api().get(`/api/v1/organizations/${rivalOrg.id}/bookings/${a.id}`).set(bearer(rival)))
        .status,
    ).toBe(404);
    expect(
      data<StudioBookingRow[]>(
        await api().get(`/api/v1/organizations/${rivalOrg.id}/bookings`).set(bearer(rival)),
      ),
    ).toEqual([]);
    const staff = await member('checkin_staff');
    expect((await api().get(orgUrl('/bookings')).set(bearer(staff))).status).toBe(403);
    // Event managers read bookings but not payment details.
    const manager = await member('event_manager');
    const detail = data<StudioBookingDetail>(
      await api()
        .get(orgUrl(`/bookings/${a.id}`))
        .set(bearer(manager))
        .expect(200),
    );
    expect(detail.payments).toEqual([]);
  });
});

describe('finance', () => {
  it('distinguishes gross, captured, refunds and net in integer paise', async () => {
    const a = await paidBooking(w, alice, 2); // 99,800 captured
    await paidBooking(w, bob, 1); // 49,900 captured
    await freeBooking(w, bob, 1); // 0
    await api()
      .post(orgUrl(`/bookings/${a.id}/refunds`))
      .set(bearer(w.owner))
      .send({ amount: 30_000 })
      .expect(201);
    await settleRefunds(w);

    const summary = data<FinanceSummary>(
      await api().get(orgUrl('/finance/summary')).set(bearer(w.owner)).expect(200),
    );
    expect(summary).toMatchObject({
      currency: 'INR',
      grossSales: 149_700,
      discounts: 0,
      captured: 149_700,
      refunded: 30_000,
      pendingRefunds: 0,
      net: 119_700,
      platformFee: null,
      providerFee: null,
      netAfterFees: null,
      exceptions: { count: 0, amount: 0 },
    });
    for (const v of [summary.grossSales, summary.captured, summary.refunded, summary.net]) {
      expect(Number.isInteger(v)).toBe(true);
    }
    expect(summary.byEvent).toEqual([
      expect.objectContaining({
        eventId: w.event.id,
        ticketsSold: 4,
        captured: 149_700,
        refunded: 30_000,
        net: 119_700,
      }),
    ]);
    expect(summary.dailyCaptured.reduce((s, d) => s + d.value, 0)).toBe(149_700);
    expect(summary.dailyRefunded.reduce((s, d) => s + d.value, 0)).toBe(30_000);

    // Out of range: nothing.
    const old = data<FinanceSummary>(
      await api()
        .get(orgUrl('/finance/summary?from=2020-01-01&to=2020-02-01'))
        .set(bearer(w.owner)),
    );
    expect(old).toMatchObject({ captured: 0, refunded: 0, net: 0 });
  });

  it('reports a platform fee only when configured', async () => {
    const finance = new FinanceService({ platformFeeBps: 250 });
    await paidBooking(w, alice, 1);
    const org = {
      organizationId: w.org.id,
      permissions: new Set(['finance.read']),
    } as never;
    const now = new Date();
    const summary = await finance.summary(org, {
      from: new Date(now.getTime() - 86_400_000),
      to: now,
    });
    expect(summary).toMatchObject({
      captured: 49_900,
      platformFeeBps: 250,
      platformFee: 1_248, // 2.5% of 49,900 = 1,247.5 → rounded half up
      netAfterFees: 48_652,
    });
  });

  it('flags paid-but-unfulfilled payments as exceptions', async () => {
    await paidBooking(w, alice, 1);
    await PaymentModel.updateOne({}, { $set: { needsReview: true } });
    const summary = data<FinanceSummary>(
      await api().get(orgUrl('/finance/summary')).set(bearer(w.owner)),
    );
    expect(summary.exceptions).toEqual({ count: 1, amount: 49_900 });
  });

  it('lists a signed ledger and exports CSV safely', async () => {
    const a = await paidBooking(w, alice, 2);
    await api()
      .post(orgUrl(`/bookings/${a.id}/refunds`))
      .set(bearer(w.owner))
      .send({ amount: 10_050 })
      .expect(201);
    await settleRefunds(w);
    // A hostile customer name must not become a spreadsheet formula.
    await UserModel.updateOne({ _id: alice.user.id }, { $set: { name: '=HYPERLINK("x")' } });

    const ledger = data<LedgerEntry[]>(
      await api().get(orgUrl('/finance/ledger')).set(bearer(w.owner)).expect(200),
    );
    expect(ledger.map((e) => [e.type, e.amount])).toEqual([
      ['refund', -10_050],
      ['payment', 99_800],
    ]);

    const csv = await api().get(orgUrl('/finance/ledger.csv')).set(bearer(w.owner)).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toMatch(/attachment; filename="eventra-ledger-/);
    const lines = csv.text.trim().split('\r\n');
    expect(lines[0]).toBe(
      'Date (UTC),Type,Amount (INR),Booking,Event,Customer,Method,Provider reference',
    );
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(',refund,-100.5,');
    expect(lines[2]).toContain(',payment,998,');
    expect(csv.text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv.text).not.toMatch(/,=HYPERLINK/);
  });

  it('requires finance.read', async () => {
    const manager = await member('event_manager');
    for (const path of ['/finance/summary', '/finance/ledger', '/finance/ledger.csv']) {
      expect((await api().get(orgUrl(path)).set(bearer(manager))).status).toBe(403);
    }
    const fin = await member('finance_manager');
    expect((await api().get(orgUrl('/finance/summary')).set(bearer(fin))).status).toBe(200);
    expect(
      (await api().get(orgUrl('/finance/summary?from=2026-01-10&to=2026-01-01')).set(bearer(fin)))
        .status,
    ).toBe(400);
  });
});

describe('integrity', () => {
  it('ticket and booking counts agree', async () => {
    await paidBooking(w, alice, 3);
    const booked = await BookingModel.aggregate<{ q: number }>([
      { $match: { status: 'confirmed' } },
      { $group: { _id: null, q: { $sum: '$quantity' } } },
    ]);
    expect(await IssuedTicketModel.countDocuments()).toBe(booked[0]!.q);
  });
});
