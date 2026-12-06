import type {
  ApiErrorResponse,
  AttendeeDetail,
  AttendeeRow,
  CheckinLogEntry,
  CheckinResult,
  CheckinStats,
  OrganizerEvent,
} from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuditLogModel } from '../../src/modules/audit/audit-log.model.js';
import { CheckinLogModel } from '../../src/modules/checkin/checkin-log.model.js';
import { IssuedTicketModel } from '../../src/modules/digital-tickets/issued-ticket.model.js';
import { EventModel } from '../../src/modules/events/event.model.js';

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
import { completeEventBody, createCategory } from './helpers/event-harness.js';
import { addMember, createOrganization } from './helpers/org-harness.js';

useTestDatabase('checkin');

let w: CommerceWorld;
let alice: SignedIn;
let staff: SignedIn;

const api = () => request(w.h.app);
const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const base = () => `/api/v1/organizations/${w.org.id}/events/${w.event.id}/checkin`;

beforeEach(async () => {
  w = await createCommerceWorld();
  alice = await signUpAndLogin(w.h, 'alice@example.com', { name: 'Alice Attendee' });
  staff = await signUpAndLogin(w.h, 'staff@example.com', { name: 'Sam Scanner' });
  await addMember(w.org.id, staff, 'checkin_staff');
});

/** Issues tickets for alice and returns their raw QR credentials (as the QR encodes them). */
async function credentials(quantity = 1): Promise<{ ticketId: string; credential: string }[]> {
  const booking = await paidBooking(w, alice, quantity);
  const tickets = await IssuedTicketModel.find({ bookingId: booking.id })
    .select('+credentialNonce')
    .sort({ sequence: 1 })
    .lean();
  return tickets.map((t) => ({
    ticketId: t.ticketId,
    credential: w.h.services.issuedTickets.credentialFor(t.credentialNonce),
  }));
}

const scan = (user: SignedIn, codeValue: string, method = 'camera') =>
  api().post(`${base()}/scan`).set(bearer(user)).send({ code: codeValue, method });

describe('verification', () => {
  it('accepts a valid ticket once and reports it as used afterwards', async () => {
    const [t] = await credentials();
    const first = data<CheckinResult>(await scan(staff, t!.credential).expect(200));
    expect(first).toMatchObject({
      result: 'accepted',
      accepted: true,
      attendee: { ticketId: t!.ticketId, holderName: 'Alice Attendee', status: 'used' },
    });
    const second = data<CheckinResult>(await scan(staff, t!.credential).expect(200));
    expect(second).toMatchObject({
      result: 'already_used',
      accepted: false,
      attendee: { checkedInByName: 'Sam Scanner' },
    });
    const stored = (await IssuedTicketModel.findOne({ ticketId: t!.ticketId }).lean())!;
    expect(stored.status).toBe('used');
    expect(stored.checkedInBy?.toString()).toBe(staff.user.id);
    expect(await CheckinLogModel.countDocuments({ eventId: w.event.id })).toBe(2);
  });

  it('admits exactly one of many simultaneous scans of the same code', async () => {
    const [t] = await credentials();
    const results = await Promise.all(Array.from({ length: 12 }, () => scan(staff, t!.credential)));
    const outcomes = results.map((r) => data<CheckinResult>(r).result);
    expect(outcomes.filter((o) => o === 'accepted')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'already_used')).toHaveLength(11);
    expect(await CheckinLogModel.countDocuments({ result: 'accepted' })).toBe(1);
  });

  it('rejects unknown, malformed and forged codes as invalid', async () => {
    await credentials();
    for (const value of ['hello', 'EVT1.' + 'A'.repeat(43), 'TKT-ZZZZZZZZZZ', '{"ticket":"x"}']) {
      expect(data<CheckinResult>(await scan(staff, value).expect(200))).toMatchObject({
        result: 'invalid',
        attendee: null,
      });
    }
  });

  it('supports manual ticket-ID entry with the same atomic rule', async () => {
    const [t] = await credentials();
    const res = data<CheckinResult>(
      await scan(staff, t!.ticketId.toLowerCase(), 'manual_entry').expect(200),
    );
    expect(res.result).toBe('accepted');
    expect(data<CheckinResult>(await scan(staff, t!.credential)).result).toBe('already_used');
    expect(await CheckinLogModel.countDocuments({ method: 'manual_entry' })).toBe(1);
  });

  it('reports refunded, cancelled and revoked tickets', async () => {
    const [a, b, c] = await credentials(3);
    await IssuedTicketModel.updateOne({ ticketId: a!.ticketId }, { $set: { status: 'refunded' } });
    await IssuedTicketModel.updateOne({ ticketId: b!.ticketId }, { $set: { status: 'cancelled' } });
    await api()
      .post(`/api/v1/organizations/${w.org.id}/issued-tickets/${c!.ticketId}/revoke`)
      .set(bearer(w.owner))
      .send({ reason: 'Chargeback' })
      .expect(200);
    expect(data<CheckinResult>(await scan(staff, a!.credential)).result).toBe('refunded');
    expect(data<CheckinResult>(await scan(staff, b!.credential)).result).toBe('cancelled');
    expect(data<CheckinResult>(await scan(staff, c!.credential)).result).toBe('revoked');
  });

  it('a real refund voids the ticket before the door', async () => {
    const booking = await paidBooking(w, alice, 1);
    const ticket = (await IssuedTicketModel.findOne({ bookingId: booking.id })
      .select('+credentialNonce')
      .lean())!;
    await api()
      .post(`/api/v1/organizations/${w.org.id}/bookings/${booking.id}/refunds`)
      .set(bearer(w.owner))
      .send({})
      .expect(201);
    await settleRefunds(w);
    const credential = w.h.services.issuedTickets.credentialFor(ticket.credentialNonce);
    expect(data<CheckinResult>(await scan(staff, credential)).result).toBe('refunded');
  });

  it('flags tickets for another event of the same organization', async () => {
    const [t] = await credentials();
    const categoryId = (await createCategory(w.h, 'Theatre')).id;
    const other = data<OrganizerEvent>(
      await api()
        .post(`/api/v1/organizations/${w.org.id}/events`)
        .set(bearer(w.owner))
        .send({ ...completeEventBody(categoryId, 9), title: 'Second Night' })
        .expect(201),
    );
    await EventModel.updateOne({ _id: other.id }, { $set: { status: 'published' } });
    const res = data<CheckinResult>(
      await api()
        .post(`/api/v1/organizations/${w.org.id}/events/${other.id}/checkin/scan`)
        .set(bearer(staff))
        .send({ code: t!.credential })
        .expect(200),
    );
    expect(res).toMatchObject({ result: 'wrong_event', ticketEventTitle: w.event.title });
    // Not consumed.
    expect((await IssuedTicketModel.findOne({ ticketId: t!.ticketId }).lean())!.status).toBe(
      'valid',
    );
  });

  it("never reveals another organization's tickets", async () => {
    const [t] = await credentials();
    const rival = await signUpAndLogin(w.h, 'rival@example.com', { name: 'Rita Rival' });
    const rivalOrg = await createOrganization(w.h, rival, { name: 'Rival Collective' });
    const categoryId = (await createCategory(w.h, 'Comedy')).id;
    const rivalEvent = data<OrganizerEvent>(
      await api()
        .post(`/api/v1/organizations/${rivalOrg.id}/events`)
        .set(bearer(rival))
        .send(completeEventBody(categoryId, 9))
        .expect(201),
    );
    await EventModel.updateOne({ _id: rivalEvent.id }, { $set: { status: 'published' } });
    const res = data<CheckinResult>(
      await api()
        .post(`/api/v1/organizations/${rivalOrg.id}/events/${rivalEvent.id}/checkin/scan`)
        .set(bearer(rival))
        .send({ code: t!.credential })
        .expect(200),
    );
    expect(res).toMatchObject({ result: 'invalid', attendee: null });
    // And they can't address our event through their organization.
    expect(
      (
        await api()
          .post(`/api/v1/organizations/${rivalOrg.id}/events/${w.event.id}/checkin/scan`)
          .set(bearer(rival))
          .send({ code: t!.credential })
      ).status,
    ).toBe(404);
  });

  it('rejects scans for a cancelled event', async () => {
    const [t] = await credentials();
    await EventModel.updateOne({ _id: w.event.id }, { $set: { status: 'cancelled' } });
    // Ticket still "valid" in this artificial state; the event check catches it.
    expect(data<CheckinResult>(await scan(staff, t!.credential)).result).toBe('cancelled');
  });
});

describe('permissions', () => {
  it('requires checkin.scan to scan and checkin.read to view', async () => {
    const [t] = await credentials();
    const finance = await signUpAndLogin(w.h, 'fin@example.com', { name: 'Fin Manager' });
    await addMember(w.org.id, finance, 'finance_manager');
    const denied = await scan(finance, t!.credential);
    expect(denied.status).toBe(403);
    expect(code(denied)).toBe('FORBIDDEN');
    expect((await api().get(`${base()}/stats`).set(bearer(finance))).status).toBe(403);
    expect((await api().get(`${base()}/stats`).set(bearer(staff))).status).toBe(200);
    expect((await api().get(`${base()}/stats`).set(bearer(alice))).status).toBe(404);
    // A customer can't check themselves in.
    expect((await scan(alice, t!.credential)).status).toBe(404);
  });
});

describe('dashboard and attendees', () => {
  it('reports live metrics', async () => {
    const tickets = await credentials(3);
    await freeBooking(w, alice, 1);
    await scan(staff, tickets[0]!.credential);
    await scan(staff, tickets[0]!.credential); // rejected: already used
    await scan(staff, 'garbage'); // rejected: invalid
    const stats = data<CheckinStats>(await api().get(`${base()}/stats`).set(bearer(staff)));
    expect(stats).toMatchObject({
      admissible: 4,
      checkedIn: 1,
      remaining: 3,
      voided: 0,
      rejectedScans: 2,
      lastHourCheckIns: 1,
    });
    expect(stats.byTicketType).toHaveLength(2);
    const logs = data<CheckinLogEntry[]>(await api().get(`${base()}/logs`).set(bearer(staff)));
    expect(logs.map((l) => l.result)).toEqual(['invalid', 'already_used', 'accepted']);
  });

  it('searches, filters and paginates attendees; shows history', async () => {
    const tickets = await credentials(2);
    const bob = await signUpAndLogin(w.h, 'bob@example.com', { name: 'Bob Buyer' });
    await freeBooking(w, bob, 1);
    await scan(staff, tickets[0]!.credential);

    const all = await api().get(`${base()}/attendees?limit=2`).set(bearer(staff)).expect(200);
    expect(data<AttendeeRow[]>(all)).toHaveLength(2);
    expect(
      (all.body as { meta: { pagination: { totalItems: number } } }).meta.pagination.totalItems,
    ).toBe(3);
    const bobs = data<AttendeeRow[]>(
      await api().get(`${base()}/attendees?q=bob`).set(bearer(staff)),
    );
    expect(bobs.map((r) => r.holderName)).toEqual(['Bob Buyer']);
    const inside = data<AttendeeRow[]>(
      await api().get(`${base()}/attendees?filter=checked_in`).set(bearer(staff)),
    );
    expect(inside).toHaveLength(1);
    expect(inside[0]).toMatchObject({ checkedInByName: 'Sam Scanner' });
    const notYet = data<AttendeeRow[]>(
      await api()
        .get(`${base()}/attendees?filter=not_checked_in&ticketTypeId=${w.paid.id}`)
        .set(bearer(staff)),
    );
    expect(notYet).toHaveLength(1);

    const detail = data<AttendeeDetail>(
      await api().get(`${base()}/attendees/${tickets[0]!.ticketId}`).set(bearer(staff)),
    );
    expect(detail.history.map((h) => h.result)).toEqual(['accepted']);
  });

  it('manual check-in and audited reversal', async () => {
    const [t] = await credentials();
    const manual = data<CheckinResult>(
      await api()
        .post(`${base()}/attendees/${t!.ticketId}/check-in`)
        .set(bearer(staff))
        .expect(200),
    );
    expect(manual.result).toBe('accepted');
    expect(
      data<CheckinResult>(
        await api().post(`${base()}/attendees/${t!.ticketId}/check-in`).set(bearer(staff)),
      ).result,
    ).toBe('already_used');

    // Reason is mandatory.
    expect(
      (await api().post(`${base()}/attendees/${t!.ticketId}/reverse`).set(bearer(staff)).send({}))
        .status,
    ).toBe(400);
    const reversed = data<AttendeeDetail>(
      await api()
        .post(`${base()}/attendees/${t!.ticketId}/reverse`)
        .set(bearer(staff))
        .send({ reason: 'Scanned the wrong person' })
        .expect(200),
    );
    expect(reversed).toMatchObject({ status: 'valid', checkedInAt: null });
    expect(reversed.history[0]).toMatchObject({
      method: 'reversal',
      reason: 'Scanned the wrong person',
    });
    expect(await AuditLogModel.countDocuments({ action: 'checkin.reversed' })).toBe(1);
    expect(
      code(
        await api()
          .post(`${base()}/attendees/${t!.ticketId}/reverse`)
          .set(bearer(staff))
          .send({ reason: 'Again' }),
      ),
    ).toBe('TICKET_NOT_CHECKED_IN');
    // Admittable again with the same QR.
    expect(data<CheckinResult>(await scan(staff, t!.credential)).result).toBe('accepted');
  });
});
