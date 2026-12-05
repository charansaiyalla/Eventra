import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { optionalLimiter } from '../../middleware/rate-limit.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';
import { objectIdSchema } from '../../utils/schemas.js';

import type { PaymentsService } from './payments.service.js';

const verifySchema = z.strictObject({
  razorpay_order_id: z.string().regex(/^order_[A-Za-z0-9]{6,40}$/),
  razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/),
  razorpay_signature: z.string().regex(/^[a-f0-9]{64}$/i),
});

/** Path of the webhook (its raw body is kept for signature verification, see app.ts). */
export const RAZORPAY_WEBHOOK_PATH = '/payments/webhooks/razorpay';

export function createPaymentsRouter({
  payments,
  authenticate,
  rateLimitsEnabled,
}: {
  payments: PaymentsService;
  authenticate: RequestHandler;
  rateLimitsEnabled: boolean;
}): Router {
  const router = Router();
  const limiter = optionalLimiter(rateLimitsEnabled, {
    prefix: 'payments',
    windowMs: 60_000,
    max: 30,
  });
  const noStore: RequestHandler = (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  };

  /** Public: whether online payments are configured (the client hides "Pay" otherwise). */
  router.get('/payments/config', (req, res) => {
    sendSuccess(req, res, { message: 'Payments', data: { enabled: payments.enabled } });
  });

  /**
   * Razorpay webhook. No user auth: authenticity comes from the HMAC of the raw
   * body. Always JSON-acknowledged; errors make Razorpay retry.
   */
  router.post(RAZORPAY_WEBHOOK_PATH, async (req, res) => {
    const outcome = await payments.handleWebhook(
      req.rawBody,
      req.get('x-razorpay-signature') ?? undefined,
      req.get('x-razorpay-event-id') ?? undefined,
    );
    sendSuccess(req, res, { message: 'Webhook received', data: { outcome } });
  });

  router.post(
    '/bookings/:bookingId/payment-order',
    authenticate,
    noStore,
    limiter,
    validate({ params: z.object({ bookingId: objectIdSchema }) }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Payment order',
        data: await payments.createOrder(userId, params.bookingId, getRequestContext(req)),
      });
    }),
  );

  router.get(
    '/bookings/:bookingId/payment-status',
    authenticate,
    noStore,
    validate({ params: z.object({ bookingId: objectIdSchema }) }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Payment status',
        data: await payments.status(userId, params.bookingId),
      });
    }),
  );

  router.post(
    '/payments/verify',
    authenticate,
    noStore,
    limiter,
    validate({ body: verifySchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      const result = await payments.verifyCheckout(
        userId,
        {
          orderId: body.razorpay_order_id,
          paymentId: body.razorpay_payment_id,
          signature: body.razorpay_signature,
        },
        getRequestContext(req),
      );
      sendSuccess(req, res, { message: 'Payment checked', data: result });
    }),
  );

  return router;
}
