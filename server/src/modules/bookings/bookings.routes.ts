import { BOOKING_STATUSES, COUPON_DISCOUNT_TYPES } from '@eventra/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { authorize, requireOrganization } from '../../middleware/authorize.middleware.js';
import { optionalLimiter } from '../../middleware/rate-limit.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';
import { objectIdSchema, optionalText, paginationQuery } from '../../utils/schemas.js';
import type { CouponsService } from '../coupons/coupons.service.js';

import type { BookingsService } from './bookings.service.js';

const couponCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9_-]{3,30}$/, 'Codes use letters, digits, "-" and "_"');

const quoteSchema = z.strictObject({ groupId: objectIdSchema, couponCode: couponCode.optional() });
const createSchema = z.strictObject({
  groupId: objectIdSchema,
  couponCode: couponCode.optional(),
  acceptTerms: z.literal(true, { error: 'Please accept the terms to continue' }),
});
const bookingParams = z.object({ bookingId: objectIdSchema });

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

/** `/checkout` and `/bookings`: the signed-in customer's side. */
export function createBookingsRouter({
  bookings,
  authenticate,
  rateLimitsEnabled,
}: {
  bookings: BookingsService;
  authenticate: RequestHandler;
  rateLimitsEnabled: boolean;
}): { checkout: Router; bookings: Router } {
  const noStore: RequestHandler = (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  };
  const limiter = optionalLimiter(rateLimitsEnabled, {
    prefix: 'checkout',
    windowMs: 60_000,
    max: 30,
  });

  const checkout = Router();
  checkout.use(authenticate, noStore);
  checkout.post(
    '/quote',
    limiter,
    validate({ body: quoteSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Quote',
        data: await bookings.quote(userId, body.groupId, body.couponCode),
      });
    }),
  );

  const router = Router();
  router.use(authenticate, noStore);
  router.post(
    '/',
    limiter,
    validate({ body: createSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      const booking = await bookings.create(
        userId,
        body,
        idempotencyKey(req.get('Idempotency-Key')),
        getRequestContext(req),
      );
      sendSuccess(req, res, { statusCode: 201, message: 'Booking created', data: booking });
    }),
  );
  router.get(
    '/',
    validate({ query: paginationQuery(10, 50) }, async ({ query }, req, res) => {
      const { userId } = requireAuth(req);
      const { items, pagination } = await bookings.list(userId, query.page, query.limit);
      sendSuccess(req, res, { message: 'Bookings', data: items, pagination });
    }),
  );
  router.get(
    '/:bookingId',
    validate({ params: bookingParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Booking',
        data: await bookings.get(userId, params.bookingId),
      });
    }),
  );
  router.post(
    '/:bookingId/cancel',
    validate({ params: bookingParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Booking cancelled',
        data: await bookings.cancel(userId, params.bookingId, getRequestContext(req)),
      });
    }),
  );

  return { checkout, bookings: router };
}

const dateTime = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .nullable()
  .optional();
const couponFields = {
  code: couponCode,
  description: optionalText(200),
  discountType: z.enum(COUPON_DISCOUNT_TYPES),
  discountValue: z.number().int().min(1).max(100_000_000),
  eventIds: z.array(objectIdSchema).max(100).optional(),
  startsAt: dateTime,
  expiresAt: dateTime,
  minPurchaseAmount: z.number().int().min(0).max(100_000_000).optional(),
  maxDiscountAmount: z.number().int().min(1).max(100_000_000).nullable().optional(),
  totalRedemptionLimit: z.number().int().min(1).max(1_000_000).nullable().optional(),
  perCustomerLimit: z.number().int().min(1).max(100).optional(),
};
const couponParams = z.object({ couponId: objectIdSchema });

/** `/organizations/:organizationId/coupons` (pricing is ticket management). */
export function createCouponsRouter({ coupons }: { coupons: CouponsService }): Router {
  const router = Router({ mergeParams: true });
  router.get(
    '/',
    authorize('ticket.read', { allowSuspendedOrganization: true }),
    validate({ query: paginationQuery(20, 50) }, async ({ query }, req, res) => {
      const { items, pagination } = await coupons.list(
        requireOrganization(req),
        query.page,
        query.limit,
      );
      sendSuccess(req, res, { message: 'Coupons', data: items, pagination });
    }),
  );
  router.post(
    '/',
    authorize('ticket.manage'),
    validate({ body: z.strictObject(couponFields) }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        statusCode: 201,
        message: 'Coupon created',
        data: await coupons.create(requireOrganization(req), userId, body, getRequestContext(req)),
      });
    }),
  );
  router.patch(
    '/:couponId',
    authorize('ticket.manage'),
    validate(
      {
        params: couponParams,
        body: z
          .strictObject({ ...couponFields, isActive: z.boolean() })
          .partial()
          .refine((v) => Object.keys(v).length > 0, 'Nothing to update'),
      },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: 'Coupon updated',
          data: await coupons.update(
            requireOrganization(req),
            userId,
            params.couponId,
            body,
            getRequestContext(req),
          ),
        });
      },
    ),
  );
  return router;
}

/** `/organizations/:organizationId/events/:eventId/bookings`. */
export function createEventBookingsRouter({ bookings }: { bookings: BookingsService }): Router {
  const router = Router({ mergeParams: true });
  router.get(
    '/',
    authorize('booking.read', { allowSuspendedOrganization: true }),
    validate(
      {
        params: z.object({ eventId: objectIdSchema }),
        query: paginationQuery(20, 100).extend({
          status: z.enum(BOOKING_STATUSES).optional(),
        }),
      },
      async ({ params, query }, req, res) => {
        const { items, pagination } = await bookings.listForEvent(
          requireOrganization(req),
          params.eventId,
          query.page,
          query.limit,
          query.status,
        );
        sendSuccess(req, res, { message: 'Bookings', data: items, pagination });
      },
    ),
  );
  return router;
}
