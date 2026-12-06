/**
 * End-to-end test API. TEST CODE ONLY — never built or deployed.
 *
 * Runs the real Eventra app (createApp + createServices) against an isolated
 * MongoDB database (`eventra_e2e`, dropped at start) with safe stand-ins for
 * external services: a fake Razorpay gateway (test signatures, no money), an
 * in-memory email transport, a fake Cloudinary client and no AI provider.
 *
 * Seeds: an organizer with a published event (paid + free tickets) and a
 * coupon, a verified customer and a super admin. Adds one E2E-only endpoint,
 * POST /__e2e/pay/:orderId, used by the browser stub of Razorpay Checkout to
 * complete a test payment.
 *
 *   E2E_MONGODB_URI=mongodb://127.0.0.1:27028/?replicaSet=rs0 pnpm --filter @eventra/server e2e:server
 */
import express from 'express';
import mongoose from 'mongoose';
import request from 'supertest';

import { applyIndexes } from '../../src/infrastructure/database/indexes/index-manager.js';
import { indexedModels } from '../../src/infrastructure/database/indexes/index-registry.js';
import { logger } from '../../src/infrastructure/logging/logger.js';
import { syncSystemRoles } from '../../src/modules/organizations/role.model.js';
import { bearer, signUpAndLogin } from '../db/helpers/auth-harness.js';
import { createCommerceWorld } from '../db/helpers/commerce-harness.js';
import { checkoutSignature } from '../db/helpers/fake-razorpay.js';

const PORT = Number(process.env.E2E_API_PORT ?? 4199);
const CLIENT = process.env.E2E_CLIENT_URL ?? 'http://localhost:5199';
const URI = process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27028/?replicaSet=rs0';

async function main(): Promise<void> {
  await mongoose.connect(URI, { dbName: 'eventra_e2e', serverSelectionTimeoutMS: 10_000 });
  await mongoose.connection.db!.dropDatabase();
  await applyIndexes(indexedModels, { logger });
  await syncSystemRoles();

  const w = await createCommerceWorld({
    aiProvider: null,
    config: {
      clientUrl: CLIENT,
      // Every browser request in the suite comes from one IP; the accessibility
      // sweep alone loads ~70 pages a minute. Production limits are unchanged.
      rateLimit: { windowMs: 60_000, max: 5_000 },
      media: { cloudinary: { cloudName: 'demo', apiKey: '1', apiSecret: 'x' } },
    },
    eventBody: {
      title: 'Midnight Jazz Live',
      policies: {
        refundRules: {
          allowCancellation: true,
          requiresApproval: true,
          tiers: [{ hoursBeforeStart: 24, refundBps: 10_000 }],
        },
      },
    },
  });
  await signUpAndLogin(w.h, 'customer@e2e.test', { name: 'Cora Customer' });
  await signUpAndLogin(w.h, 'admin@e2e.test', { name: 'Ada Admin', platformRole: 'super_admin' });
  await request(w.h.app)
    .post(`/api/v1/organizations/${w.org.id}/coupons`)
    .set(bearer(w.owner))
    .send({ code: 'JAZZ10', discountType: 'percentage', discountValue: 1_000, perCustomerLimit: 1 })
    .then((r) => {
      if (r.status !== 201) logger.warn({ body: r.body as unknown }, 'E2E coupon seed failed');
    });

  const app = express();
  app.use('/__e2e', (req, res, next) => {
    res.set('Access-Control-Allow-Origin', CLIENT);
    res.set('Access-Control-Allow-Headers', 'content-type');
    if (req.method === 'OPTIONS') return void res.sendStatus(204);
    next();
  });
  app.post('/__e2e/pay/:orderId', (req, res) => {
    const orderId = req.params.orderId;
    const payment = w.razorpay.pay(orderId, 'captured');
    res.json({
      razorpay_order_id: orderId,
      razorpay_payment_id: payment.id,
      razorpay_signature: checkoutSignature(orderId, payment.id),
    });
  });
  app.get('/__e2e/state', (_req, res) => {
    res.json({
      organizationId: w.org.id,
      eventId: w.event.id,
      eventSlug: w.event.slug,
      ownerEmail: 'owner@example.com',
    });
  });
  // Delivers outbox messages (ticket emails, notifications) on demand.
  app.post('/__e2e/dispatch', async (_req, res) => {
    res.json(await w.h.services.outbox.dispatchDue());
  });
  app.use(w.h.app);
  app.listen(PORT, () => logger.info(`E2E API on http://localhost:${PORT} (client ${CLIENT})`));
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'E2E server failed');
  process.exit(1);
});
