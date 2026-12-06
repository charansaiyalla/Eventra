/**
 * Controlled load test. TEST CODE ONLY — never run against production.
 *
 * Starts an isolated in-process API (real app + MongoDB database
 * `eventra_perf`, dropped first; fake Razorpay/email) with a realistic dataset,
 * then drives each scenario with autocannon and prints a results table.
 *
 *   PERF_MONGODB_URI=mongodb://127.0.0.1:27028/?replicaSet=rs0 pnpm --filter @eventra/server perf
 *
 * Env: PERF_DURATION (s, default 10), PERF_CONNECTIONS (default 20),
 * PERF_ONLY (comma-separated substrings: run only matching scenarios).
 */
import type { AddressInfo } from 'node:net';

import autocannon from 'autocannon';
import mongoose from 'mongoose';
import request from 'supertest';

import { applyIndexes } from '../../src/infrastructure/database/indexes/index-manager.js';
import { indexedModels } from '../../src/infrastructure/database/indexes/index-registry.js';
import { logger } from '../../src/infrastructure/logging/logger.js';
import { IssuedTicketModel } from '../../src/modules/digital-tickets/issued-ticket.model.js';
import { syncSystemRoles } from '../../src/modules/organizations/role.model.js';
import {
  bearer,
  DEFAULT_PASSWORD,
  signUpAndLogin,
  type SignedIn,
} from '../db/helpers/auth-harness.js';
import { createCommerceWorld, freeBooking, paidBooking } from '../db/helpers/commerce-harness.js';
import { addTicketType, completeEventBody, createCategory } from '../db/helpers/event-harness.js';
import { addMember } from '../db/helpers/org-harness.js';

const URI = process.env.PERF_MONGODB_URI ?? 'mongodb://127.0.0.1:27028/?replicaSet=rs0';
const DURATION = Number(process.env.PERF_DURATION ?? 10);
const CONNECTIONS = Number(process.env.PERF_CONNECTIONS ?? 20);

interface Row {
  scenario: string;
  requests: number;
  rps: number;
  p50: number;
  p97_5: number;
  p99: number;
  errors: number;
  non2xx: number;
}

async function main(): Promise<void> {
  await mongoose.connect(URI, { dbName: 'eventra_perf', serverSelectionTimeoutMS: 10_000 });
  await mongoose.connection.db!.dropDatabase();
  await applyIndexes(indexedModels, { logger });
  await syncSystemRoles();

  // --- Dataset: 1 organizer, 30 published events, 200 customers with bookings ---
  const w = await createCommerceWorld({
    aiProvider: null,
    config: { rateLimit: { max: 1_000_000_000 } },
  });
  const categoryId = (await createCategory(w.h, 'Concerts')).id;
  for (let i = 0; i < 29; i += 1) {
    const ev = (
      await request(w.h.app)
        .post(`/api/v1/organizations/${w.org.id}/events`)
        .set(bearer(w.owner))
        .send({ ...completeEventBody(categoryId, 3 + (i % 20)), title: `Load Test Concert ${i}` })
    ).body as { data: { id: string } };
    await addTicketType(w.h, w.owner, w.org.id, ev.data.id, { price: 49_900, capacity: 500 });
    await request(w.h.app)
      .post(`/api/v1/organizations/${w.org.id}/events/${ev.data.id}/publish`)
      .set(bearer(w.owner))
      .send({});
  }
  const bulk = await addTicketType(w.h, w.owner, w.org.id, w.event.id, {
    name: 'Load tier',
    price: 0,
    capacity: 100_000,
    perCustomerLimit: null,
    maxPerOrder: 10,
  });
  const customers: SignedIn[] = [];
  for (let i = 0; i < 40; i += 1) {
    const c = await signUpAndLogin(w.h, `load${i}@perf.test`, { name: `Load Customer ${i}` });
    customers.push(c);
    if (i < 20) await paidBooking(w, c, 1);
    else await freeBooking(w, c, 1);
  }
  // Distinct customers for the reservation scenario: one hold each (the API
  // allows one active hold per customer per event).
  const reservers: SignedIn[] = [];
  for (let i = 0; i < 200; i += 1) {
    reservers.push(await signUpAndLogin(w.h, `reserve${i}@perf.test`, { name: `Reserver ${i}` }));
  }
  const staff = await signUpAndLogin(w.h, 'staff@perf.test', { name: 'Perf Staff' });
  await addMember(w.org.id, staff, 'checkin_staff');
  const admin = await signUpAndLogin(w.h, 'admin@perf.test', {
    name: 'Perf Admin',
    platformRole: 'super_admin',
  });
  const ticket = (await IssuedTicketModel.findOne().select('+credentialNonce').lean())!;
  const credential = w.h.services.issuedTickets.credentialFor(ticket.credentialNonce);

  const server = w.h.app.listen(0);
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const base = `${origin}/api/v1`;
  const auth = (t: { accessToken: string }) => ({ authorization: `Bearer ${t.accessToken}` });
  const json = { 'content-type': 'application/json' };

  let customerIndex = 0;
  const scenarios: { name: string; opts: Partial<autocannon.Options> }[] = [
    { name: 'GET homepage feed (/marketplace/home)', opts: { url: `${base}/marketplace/home` } },
    {
      name: 'GET event search (/events?q=concert)',
      opts: { url: `${base}/events?q=concert&limit=12` },
    },
    { name: 'GET event detail', opts: { url: `${base}/events/${w.event.slug}` } },
    {
      name: 'POST login (password hashing)',
      opts: {
        url: `${base}/auth/login`,
        method: 'POST',
        headers: { ...json, origin: 'http://localhost:5173', 'x-requested-with': 'XMLHttpRequest' },
        body: JSON.stringify({ email: 'load0@perf.test', password: DEFAULT_PASSWORD }),
      },
    },
    {
      name: 'POST reservation (atomic inventory, 200 distinct customers)',
      opts: {
        url: origin,
        amount: reservers.length,
        requests: [
          {
            method: 'POST',
            path: '/api/v1/reservations',
            setupRequest: (req) => {
              const c = reservers[customerIndex++ % reservers.length]!;
              return {
                ...req,
                headers: { ...json, ...auth(c) },
                body: JSON.stringify({ items: [{ ticketTypeId: bulk.id, quantity: 1 }] }),
              };
            },
          },
        ],
      },
    },
    {
      name: 'POST QR verification (scan)',
      opts: {
        url: `${base}/organizations/${w.org.id}/events/${w.event.id}/checkin/scan`,
        method: 'POST',
        headers: { ...json, ...auth(staff) },
        body: JSON.stringify({ code: credential }),
      },
    },
    {
      name: 'GET attendee list',
      opts: {
        url: `${base}/organizations/${w.org.id}/events/${w.event.id}/checkin/attendees`,
        headers: auth(staff),
      },
    },
    {
      name: 'GET organizer dashboard',
      opts: { url: `${base}/organizations/${w.org.id}/studio/dashboard`, headers: auth(w.owner) },
    },
    {
      name: 'GET super admin dashboard',
      opts: { url: `${base}/admin/dashboard`, headers: auth(admin) },
    },
  ];

  const only = (process.env.PERF_ONLY ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  const selected = only.length
    ? scenarios.filter((s) => only.some((o) => s.name.toLowerCase().includes(o)))
    : scenarios;

  const rows: Row[] = [];
  for (const s of selected) {
    const result = await autocannon({
      duration: DURATION,
      connections: CONNECTIONS,
      ...s.opts,
    } as autocannon.Options);
    rows.push({
      scenario: s.name,
      requests: result.requests.total,
      rps: Math.round(result.requests.average),
      p50: result.latency.p50,
      p97_5: result.latency.p97_5,
      p99: result.latency.p99,
      errors: result.errors + result.timeouts,
      non2xx: result.non2xx,
    });
    process.stdout.write(`done: ${s.name}\n`);
  }
  console.table(rows);
  console.log(JSON.stringify({ duration: DURATION, connections: CONNECTIONS, rows }));
  server.close();
  await mongoose.connection.db!.dropDatabase();
  await mongoose.disconnect();
}

main().catch((err: unknown) => {
  console.error('load test failed', err);
  process.exit(1);
});
