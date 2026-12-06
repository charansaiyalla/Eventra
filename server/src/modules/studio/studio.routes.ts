import { BOOKING_STATUSES, PAYMENT_STATUSES } from '@eventra/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { authorize, requireOrganization } from '../../middleware/authorize.middleware.js';
import { optionalLimiter } from '../../middleware/rate-limit.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import {
  objectIdSchema,
  optionalText,
  paginationQuery,
  queryBoolean,
} from '../../utils/schemas.js';

import { resolveRange, type FinanceService } from './finance.service.js';
import type { StudioService } from './studio.service.js';

const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
};

const dateParam = z.coerce.date().optional();
const rangeQuery = z.object({
  from: dateParam,
  to: dateParam,
  eventId: objectIdSchema.optional(),
});

/** Organizer Studio, mounted at `/organizations/:organizationId`. Granular permissions per route. */
export function createStudioRouter({
  studio,
  finance,
  rateLimitsEnabled,
}: {
  studio: StudioService;
  finance: FinanceService;
  rateLimitsEnabled: boolean;
}): Router {
  const router = Router({ mergeParams: true });
  const exportLimiter = optionalLimiter(rateLimitsEnabled, {
    prefix: 'finance-export',
    windowMs: 60_000,
    max: 10,
  });

  router.get(
    '/studio/dashboard',
    noStore,
    authorize('organization.read', { allowSuspendedOrganization: true }),
    async (req, res) => {
      sendSuccess(req, res, {
        message: 'Studio dashboard',
        data: await studio.dashboard(requireOrganization(req)),
      });
    },
  );

  router.get(
    '/studio/events/:eventId/summary',
    noStore,
    authorize('event.read', { allowSuspendedOrganization: true }),
    validate({ params: z.object({ eventId: objectIdSchema }) }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Event summary',
        data: await studio.eventSummary(requireOrganization(req), params.eventId),
      });
    }),
  );

  router.get(
    '/studio/checkin-overview',
    noStore,
    authorize('checkin.read', { allowSuspendedOrganization: true }),
    async (req, res) => {
      sendSuccess(req, res, {
        message: 'Check-in overview',
        data: await studio.checkinOverview(requireOrganization(req)),
      });
    },
  );

  router.get(
    '/bookings',
    noStore,
    authorize('booking.read', { allowSuspendedOrganization: true }),
    validate(
      {
        query: paginationQuery(25).extend({
          eventId: objectIdSchema.optional(),
          status: z.enum(BOOKING_STATUSES).optional(),
          paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
          q: optionalText(100),
          from: dateParam,
          to: dateParam,
          needsReview: queryBoolean.optional(),
        }),
      },
      async ({ query }, req, res) => {
        const result = await studio.listBookings(requireOrganization(req), {
          ...query,
          q: query.q ?? undefined,
        });
        sendSuccess(req, res, {
          message: 'Bookings',
          data: result.items,
          pagination: result.pagination,
        });
      },
    ),
  );

  router.get(
    '/bookings/:bookingId',
    noStore,
    authorize('booking.read', { allowSuspendedOrganization: true }),
    validate({ params: z.object({ bookingId: objectIdSchema }) }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Booking',
        data: await studio.bookingDetail(requireOrganization(req), params.bookingId),
      });
    }),
  );

  router.get(
    '/finance/summary',
    noStore,
    authorize('finance.read', { allowSuspendedOrganization: true }),
    validate({ query: rangeQuery }, async ({ query }, req, res) => {
      const range = resolveRange(query.from, query.to);
      sendSuccess(req, res, {
        message: 'Finance summary',
        data: await finance.summary(requireOrganization(req), { ...range, eventId: query.eventId }),
      });
    }),
  );

  router.get(
    '/finance/ledger',
    noStore,
    authorize('finance.read', { allowSuspendedOrganization: true }),
    validate(
      { query: rangeQuery.extend(paginationQuery(25).shape) },
      async ({ query }, req, res) => {
        const range = resolveRange(query.from, query.to);
        const result = await finance.ledger(
          requireOrganization(req),
          { ...range, eventId: query.eventId },
          query.page,
          query.limit,
        );
        sendSuccess(req, res, {
          message: 'Ledger',
          data: result.items,
          pagination: result.pagination,
        });
      },
    ),
  );

  router.get(
    '/finance/ledger.csv',
    noStore,
    authorize('finance.read', { allowSuspendedOrganization: true }),
    exportLimiter,
    validate({ query: rangeQuery }, async ({ query }, req, res) => {
      const range = resolveRange(query.from, query.to);
      const csv = await finance.ledgerCsv(requireOrganization(req), {
        ...range,
        eventId: query.eventId,
      });
      const day = (d: Date) => d.toISOString().slice(0, 10);
      res.set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="eventra-ledger-${day(range.from)}-to-${day(range.to)}.csv"`,
      });
      res.status(200).send(csv);
    }),
  );

  return router;
}
