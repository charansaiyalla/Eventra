import { REFUND_STATUSES } from '@eventra/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { authorize, requireOrganization } from '../../middleware/authorize.middleware.js';
import { optionalLimiter } from '../../middleware/rate-limit.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';
import { longText, objectIdSchema, optionalText, paginationQuery } from '../../utils/schemas.js';

import type { RefundsService } from './refunds.service.js';

const bookingParams = z.object({ bookingId: objectIdSchema });

/** Customer side, under `/bookings/:bookingId`. */
export function createCustomerRefundsRouter({
  refunds,
  authenticate,
  rateLimitsEnabled,
}: {
  refunds: RefundsService;
  authenticate: RequestHandler;
  rateLimitsEnabled: boolean;
}): Router {
  const router = Router();
  const limiter = optionalLimiter(rateLimitsEnabled, {
    prefix: 'refunds',
    windowMs: 60_000,
    max: 10,
  });
  const noStore: RequestHandler = (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  };

  router.get(
    '/bookings/:bookingId/refund-eligibility',
    authenticate,
    noStore,
    validate({ params: bookingParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Refund eligibility',
        data: await refunds.eligibility(userId, params.bookingId),
      });
    }),
  );

  router.get(
    '/bookings/:bookingId/refunds',
    authenticate,
    noStore,
    validate({ params: bookingParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Refunds',
        data: await refunds.listForBooking(userId, params.bookingId),
      });
    }),
  );

  router.post(
    '/bookings/:bookingId/refunds',
    authenticate,
    noStore,
    limiter,
    validate(
      { params: bookingParams, body: z.strictObject({ note: optionalText(500, true) }) },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        const result = await refunds.request(
          userId,
          params.bookingId,
          body.note ?? null,
          getRequestContext(req),
        );
        sendSuccess(req, res, {
          statusCode: 201,
          message: result.refund ? 'Refund requested' : 'Booking cancelled',
          data: result,
        });
      },
    ),
  );

  return router;
}

/** Organizer side, under `/organizations/:organizationId`. */
export function createOrganizerRefundsRouter({ refunds }: { refunds: RefundsService }): Router {
  const router = Router({ mergeParams: true });
  const refundParams = z.object({ refundId: objectIdSchema });

  router.get(
    '/refunds',
    authorize('finance.read', { allowSuspendedOrganization: true }),
    validate(
      { query: paginationQuery(20, 100).extend({ status: z.enum(REFUND_STATUSES).optional() }) },
      async ({ query }, req, res) => {
        const { items, pagination } = await refunds.listForOrganization(
          requireOrganization(req),
          query,
        );
        sendSuccess(req, res, { message: 'Refunds', data: items, pagination });
      },
    ),
  );

  router.post(
    '/refunds/:refundId/approve',
    authorize('refund.manage'),
    validate({ params: refundParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Refund approved',
        data: await refunds.approve(
          requireOrganization(req),
          userId,
          params.refundId,
          getRequestContext(req),
        ),
      });
    }),
  );

  router.post(
    '/refunds/:refundId/reject',
    authorize('refund.manage'),
    validate(
      { params: refundParams, body: z.strictObject({ reason: longText(5, 500) }) },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: 'Refund rejected',
          data: await refunds.reject(
            requireOrganization(req),
            userId,
            params.refundId,
            body.reason,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  router.post(
    '/bookings/:bookingId/refunds',
    authorize('refund.manage'),
    validate(
      {
        params: bookingParams,
        body: z.strictObject({
          amount: z.number().int().min(1).max(100_000_000).optional(),
          releaseInventory: z.boolean().optional(),
          note: optionalText(500, true),
        }),
      },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          statusCode: 201,
          message: 'Refund started',
          data: await refunds.initiate(
            requireOrganization(req),
            userId,
            params.bookingId,
            body,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  return router;
}
