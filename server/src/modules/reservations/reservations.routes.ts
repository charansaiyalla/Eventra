import { MAX_RESERVATION_ITEMS, TICKET_LIMITS } from '@eventra/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { optionalLimiter } from '../../middleware/rate-limit.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { sendSuccess } from '../../utils/api-response.js';
import { objectIdSchema } from '../../utils/schemas.js';

import type { ReservationsService } from './reservations.service.js';

const createSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        ticketTypeId: objectIdSchema,
        quantity: z.number().int().min(1).max(TICKET_LIMITS.maxPerOrder),
      }),
    )
    .min(1)
    .max(MAX_RESERVATION_ITEMS),
});
const groupParams = z.object({ groupId: objectIdSchema });

/** Optional `Idempotency-Key` header: a retried request returns the original reservation. */
function idempotencyKey(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(header)) {
    throw AppError.badRequest(
      'Idempotency-Key must be 8-100 letters, digits, "-" or "_"',
      'INVALID_IDEMPOTENCY_KEY',
    );
  }
  return header;
}

/** `/reservations`: the signed-in customer's ticket holds. */
export function createReservationsRouter({
  reservations,
  authenticate,
  rateLimitsEnabled,
}: {
  reservations: ReservationsService;
  authenticate: RequestHandler;
  rateLimitsEnabled: boolean;
}): Router {
  const router = Router();
  router.use(authenticate, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  // Holding inventory is a scarce-resource action: throttle it.
  const createLimiter = optionalLimiter(rateLimitsEnabled, {
    prefix: 'reservations',
    windowMs: 60_000,
    max: 20,
  });

  router.post(
    '/',
    createLimiter,
    validate({ body: createSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      const group = await reservations.create(
        userId,
        body,
        idempotencyKey(req.get('Idempotency-Key')),
      );
      sendSuccess(req, res, { statusCode: 201, message: 'Tickets reserved', data: group });
    }),
  );

  router.get(
    '/:groupId',
    validate({ params: groupParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Reservation',
        data: await reservations.getGroup(userId, params.groupId),
      });
    }),
  );

  router.post(
    '/:groupId/cancel',
    validate({ params: groupParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Reservation cancelled',
        data: await reservations.cancelGroup(userId, params.groupId),
      });
    }),
  );

  return router;
}
