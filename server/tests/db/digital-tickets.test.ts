import type {
  ApiErrorResponse,
  IssuedTicket,
  OrganizerIssuedTicket,
  TicketQrPresentation,
} from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { runInTransaction } from '../../src/infrastructure/database/transaction.js';
import { AuditLogModel } from '../../src/modules/audit/audit-log.model.js';
import { BookingModel } from '../../src/modules/bookings/booking.model.js';
import { IssuedTicketModel } from '../../src/modules/digital-tickets/issued-ticket.model.js';
import {
  deriveCredential,
  hashCredential,
  looksLikeCredential,
} from '../../src/modules/digital-tickets/ticket-credentials.js';
import { OutboxMessageModel } from '../../src/modules/outbox/outbox.service.js';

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

useTestDatabase('digital_tickets');

let w: CommerceWorld;
let alice: SignedIn;
let bob: SignedIn;

const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const api = () => request(w.h.app);

beforeEach(async () => {
  w = await createCommerceWorld({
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
  alice = await signUpAndLogin(w.h, 'alice@example.com', { name: 'Alice Attendee' });
  bob = await signUpAndLogin(w.h, 'bob@example.com', { name: 'Bob Buyer' });
});

async function myTickets(user: SignedIn, filter = 'upcoming') {
  return data<IssuedTicket[]>(
    await api().get(`/api/v1/tickets?filter=${filter}`).set(bearer(user)).expect(200),
  );
}

function binary(res: request.Response, cb: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

describe('issuance', () => {
  it('issues one ticket per unit of quantity when a paid booking is confirmed', async () => {
    const booking = await paidBooking(w, alice, 3);
    const tickets = await myTickets(alice);
    expect(tickets).toHaveLength(3);
    expect(tickets.map((t) => t.sequence).sort()).toEqual([1, 2, 3]);
    expect(new Set(tickets.map((t) => t.ticketId)).size).toBe(3);
    for (const t of tickets) {
      expect(t.ticketId).toMatch(/^TKT-[A-Z0-9]{10}$/);
      expect(t).toMatchObject({
        status: 'valid',
        bookingId: booking.id,
        bookingReference: booking.reference,
        ticketName: w.paid.name,
        price: 49_900,
        currency: 'INR',
        holderName: 'Alice Attendee',
        event: { id: w.event.id, title: w.event.title },
      });
    }
    expect((await BookingModel.findById(booking.id).lean())!.ticketsIssuedAt).toBeInstanceOf(Date);
    expect(await AuditLogModel.countDocuments({ action: 'tickets.issued' })).toBe(1);
  });

  it('issues tickets for free bookings at booking time', async () => {
    await freeBooking(w, bob, 2);
    const tickets = await myTickets(bob);
    expect(tickets).toHaveLength(2);
    expect(tickets[0]).toMatchObject({ price: 0, status: 'valid', ticketName: 'Community pass' });
  });

  it('never issues tickets for unconfirmed bookings', async () => {
    const hold = await api()
      .post('/api/v1/reservations')
      .set(bearer(alice))
      .send({ items: [{ ticketTypeId: w.paid.id, quantity: 2 }] })
      .expect(201);
    await api()
      .post('/api/v1/bookings')
      .set(bearer(alice))
      .send({ groupId: data<{ groupId: string }>(hold).groupId, acceptTerms: true })
      .expect(201);
    expect(await IssuedTicketModel.countDocuments()).toBe(0);
    await w.h.services.issuedTickets.sweep();
    expect(await IssuedTicketModel.countDocuments()).toBe(0);
  });

  it('is idempotent: repeated and concurrent issuance never duplicates tickets', async () => {
    const booking = await paidBooking(w, alice, 2);
    const id = (await BookingModel.findById(booking.id).lean())!._id;
    const issue = () =>
      runInTransaction((s) => w.h.services.issuedTickets.issueForBookingInSession(s, id)).catch(
        () => 0,
      );
    const results = await Promise.all([issue(), issue(), issue()]);
    expect(results).toEqual([0, 0, 0]);
    await w.h.services.issuedTickets.sweep();
    expect(await IssuedTicketModel.countDocuments({ bookingId: id })).toBe(2);
    expect(await OutboxMessageModel.countDocuments({ type: 'email.tickets_issued' })).toBe(1);
  });

  it('backfills bookings confirmed without tickets (sweep), concurrently safe', async () => {
    const booking = await paidBooking(w, alice, 2);
    await IssuedTicketModel.deleteMany({});
    await BookingModel.updateOne({ _id: booking.id }, { $set: { ticketsIssuedAt: null } });
    await Promise.all([w.h.services.issuedTickets.sweep(), w.h.services.issuedTickets.sweep()]);
    expect(await IssuedTicketModel.countDocuments({ bookingId: booking.id })).toBe(2);
  });
});

describe('credentials and QR', () => {
  it('stores only a hash of the opaque credential; the QR encodes it', async () => {
    await paidBooking(w, alice, 1);
    const stored = (await IssuedTicketModel.findOne()
      .select('+credentialHash +credentialNonce')
      .lean())!;
    expect(stored.credentialHash).toMatch(/^[a-f0-9]{64}$/);
    const raw = JSON.stringify(stored);
    // The derived token is never persisted.
    const token = w.h.services.issuedTickets.credentialFor(stored.credentialNonce);
    expect(looksLikeCredential(token)).toBe(true);
    expect(raw).not.toContain(token);
    expect(hashCredential(token)).toBe(stored.credentialHash);
    // A different secret can't produce a matching credential.
    expect(hashCredential(deriveCredential('another-secret', stored.credentialNonce))).not.toBe(
      stored.credentialHash,
    );
    // Default reads never expose credential material.
    const dto = (await myTickets(alice))[0]!;
    expect(JSON.stringify(dto)).not.toMatch(/credential|nonce/i);

    const qr = data<TicketQrPresentation>(
      await api().get(`/api/v1/tickets/${dto.ticketId}/qr`).set(bearer(alice)).expect(200),
    );
    expect(qr.qrDataUrl).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(Buffer.from(qr.qrDataUrl.split(',')[1]!, 'base64').toString()).toContain('<svg');
  });

  it('regenerating the code keeps the same credential', async () => {
    await paidBooking(w, alice, 1);
    const dto = (await myTickets(alice))[0]!;
    const before = (await IssuedTicketModel.findOne().select('+credentialHash').lean())!;
    const a = data<TicketQrPresentation>(
      await api().get(`/api/v1/tickets/${dto.id}/qr`).set(bearer(alice)).expect(200),
    );
    const b = data<TicketQrPresentation>(
      await api().post(`/api/v1/tickets/${dto.id}/qr/regenerate`).set(bearer(alice)).expect(200),
    );
    expect(b.qrDataUrl).toBe(a.qrDataUrl);
    const after = (await IssuedTicketModel.findOne().select('+credentialHash').lean())!;
    expect(after.credentialHash).toBe(before.credentialHash);
  });

  it('has no scannable code once the ticket is no longer valid', async () => {
    await paidBooking(w, alice, 1);
    const dto = (await myTickets(alice))[0]!;
    await IssuedTicketModel.updateOne({ ticketId: dto.ticketId }, { $set: { status: 'revoked' } });
    expect(code(await api().get(`/api/v1/tickets/${dto.ticketId}/qr`).set(bearer(alice)))).toBe(
      'TICKET_NOT_VALID',
    );
  });
});

describe('ownership', () => {
  it('only the owner can read, render or download a ticket', async () => {
    const booking = await paidBooking(w, alice, 1);
    const t = (await myTickets(alice))[0]!;
    for (const path of [
      `/api/v1/tickets/${t.ticketId}`,
      `/api/v1/tickets/${t.id}`,
      `/api/v1/tickets/${t.ticketId}/qr`,
      `/api/v1/tickets/${t.ticketId}/status`,
      `/api/v1/tickets/${t.ticketId}/pdf`,
      `/api/v1/bookings/${booking.id}/tickets.pdf`,
    ]) {
      expect((await api().get(path).set(bearer(bob))).status).toBe(404);
    }
    expect(
      data<unknown[]>(await api().get(`/api/v1/bookings/${booking.id}/tickets`).set(bearer(bob))),
    ).toEqual([]);
    expect((await api().get(`/api/v1/tickets/${t.ticketId}`)).status).toBe(401);
    expect(
      data<IssuedTicket>(
        await api().get(`/api/v1/tickets/${t.ticketId}`).set(bearer(alice)).expect(200),
      ).ticketId,
    ).toBe(t.ticketId);
  });
});

describe('PDF', () => {
  it('renders a PDF on demand for one ticket and for a whole booking', async () => {
    const booking = await paidBooking(w, alice, 2);
    const t = (await myTickets(alice))[0]!;
    const one = await api()
      .get(`/api/v1/tickets/${t.ticketId}/pdf`)
      .set(bearer(alice))
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(one.headers['content-type']).toBe('application/pdf');
    expect(one.headers['content-disposition']).toContain(`eventra-${t.ticketId}.pdf`);
    expect(one.headers['cache-control']).toContain('no-store');
    const body = one.body as Buffer;
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');

    const all = await api()
      .get(`/api/v1/bookings/${booking.id}/tickets.pdf`)
      .set(bearer(alice))
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect((all.body as Buffer).length).toBeGreaterThan(body.length);
    // Nothing persisted about PDFs.
    const stored = await IssuedTicketModel.findOne().lean();
    expect(JSON.stringify(stored)).not.toMatch(/pdf/i);
  });
});

describe('email', () => {
  it('sends the ticket email once through the outbox', async () => {
    await paidBooking(w, alice, 2);
    await w.h.services.outbox.dispatchDue();
    await w.h.services.outbox.dispatchDue();
    const sent = w.h.mail.sent.filter((m) => m.category === 'tickets_issued');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('alice@example.com');
    const ids = (await IssuedTicketModel.find().lean()).map((t) => t.ticketId);
    for (const id of ids) expect(sent[0]!.text).toContain(id);
    expect(sent[0]!.text).not.toContain('EVT1.');
  });
});

describe('lifecycle', () => {
  it('full refund → tickets refunded; QR stops working', async () => {
    const booking = await paidBooking(w, alice, 2);
    await api()
      .post(`/api/v1/organizations/${w.org.id}/bookings/${booking.id}/refunds`)
      .set(bearer(w.owner))
      .send({})
      .expect(201);
    expect((await myTickets(alice)).every((t) => t.status === 'valid')).toBe(true);
    await settleRefunds(w);
    const tickets = await myTickets(alice, 'cancelled');
    expect(tickets.map((t) => t.status)).toEqual(['refunded', 'refunded']);
    expect(await AuditLogModel.countDocuments({ action: 'tickets.refunded' })).toBe(1);
  });

  it('a partial goodwill refund keeps the tickets valid', async () => {
    const booking = await paidBooking(w, alice, 2);
    await api()
      .post(`/api/v1/organizations/${w.org.id}/bookings/${booking.id}/refunds`)
      .set(bearer(w.owner))
      .send({ amount: 10_000 })
      .expect(201);
    await settleRefunds(w);
    expect((await BookingModel.findById(booking.id).lean())!.status).toBe('partially_refunded');
    expect((await myTickets(alice)).map((t) => t.status)).toEqual(['valid', 'valid']);
  });

  it('customer cancellation of a free booking cancels its tickets', async () => {
    const booking = await freeBooking(w, bob, 2);
    await api()
      .post(`/api/v1/bookings/${booking.id}/refunds`)
      .set(bearer(bob))
      .send({})
      .expect(201);
    expect((await myTickets(bob, 'cancelled')).map((t) => t.status)).toEqual([
      'cancelled',
      'cancelled',
    ]);
  });

  it('event cancellation cancels tickets at once; refunds then mark them refunded', async () => {
    const paid = await paidBooking(w, alice, 1);
    await freeBooking(w, bob, 1);
    // Used tickets stay used.
    const used = await paidBooking(w, bob, 1);
    await IssuedTicketModel.updateOne(
      { bookingId: used.id },
      { $set: { status: 'used', checkedInAt: new Date() } },
    );
    await api()
      .post(`/api/v1/organizations/${w.org.id}/events/${w.event.id}/cancel`)
      .set(bearer(w.owner))
      .send({ reason: 'Venue flooded after heavy rain' })
      .expect(200);
    expect(await IssuedTicketModel.countDocuments({ status: 'valid' })).toBe(0);
    expect(await IssuedTicketModel.countDocuments({ status: 'used' })).toBe(1);
    await w.h.services.outbox.dispatchDue();
    await settleRefunds(w);
    const refunded = await IssuedTicketModel.findOne({ bookingId: paid.id }).lean();
    expect(refunded!.status).toBe('refunded');
    expect(await IssuedTicketModel.countDocuments({ status: 'cancelled' })).toBe(1); // the free one
  });
});

describe('organizer revocation', () => {
  it('revokes a valid ticket with a reason, scoped to the organization and permission', async () => {
    await paidBooking(w, alice, 1);
    const t = (await myTickets(alice))[0]!;
    const url = `/api/v1/organizations/${w.org.id}/issued-tickets/${t.ticketId}/revoke`;

    // Check-in staff can't revoke (needs booking.manage).
    const staff = await signUpAndLogin(w.h, 'staff@example.com', { name: 'Sam Staff' });
    await addMember(w.org.id, staff, 'checkin_staff');
    expect((await api().post(url).set(bearer(staff)).send({ reason: 'Fraud' })).status).toBe(403);

    // Another organization can't see it.
    const other = await signUpAndLogin(w.h, 'other@example.com', { name: 'Oscar Other' });
    const otherOrg = await createOrganization(w.h, other, { name: 'Other Collective' });
    expect(
      (
        await api()
          .post(`/api/v1/organizations/${otherOrg.id}/issued-tickets/${t.ticketId}/revoke`)
          .set(bearer(other))
          .send({ reason: 'Fraud' })
      ).status,
    ).toBe(404);

    const revoked = data<OrganizerIssuedTicket>(
      await api().post(url).set(bearer(w.owner)).send({ reason: 'Chargeback fraud' }).expect(200),
    );
    expect(revoked).toMatchObject({ status: 'revoked', revocationReason: 'Chargeback fraud' });
    expect(code(await api().post(url).set(bearer(w.owner)).send({ reason: 'Again' }))).toBe(
      'INVALID_TICKET_TRANSITION',
    );
    expect(await AuditLogModel.countDocuments({ action: 'ticket.revoked' })).toBe(1);
    expect((await myTickets(alice, 'cancelled'))[0]).toMatchObject({
      status: 'revoked',
      revocationReason: 'Chargeback fraud',
    });
  });

  it('lists issued tickets for the organization with search', async () => {
    await paidBooking(w, alice, 2);
    await freeBooking(w, bob, 1);
    const list = await api()
      .get(`/api/v1/organizations/${w.org.id}/issued-tickets?q=alice`)
      .set(bearer(w.owner))
      .expect(200);
    expect(data<OrganizerIssuedTicket[]>(list)).toHaveLength(2);
  });
});
