import { ATTENDEE_FILTERS, CHECKIN_REVERSAL_REASON_MAX } from '@eventra/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { authorize, requireOrganization } from '../../middleware/authorize.middleware.js';
import { optionalLimiter } from '../../middleware/rate-limit.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';
import { objectIdSchema, optionalText, paginationQuery, text } from '../../utils/schemas.js';

import type { CheckinService } from './checkin.service.js';

const ticketParams = z.object({
  ticketId: z.string().regex(/^TKT-[A-Z0-9]{10}$/, 'Invalid ticket ID'),
});

const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
};

/**
 * Door operations, mounted at `/organizations/:organizationId/events/:eventId/checkin`.
 * Verification needs the server (no offline mode): scanners must be online.
 */
export function createCheckinRouter({
  checkin,
  rateLimitsEnabled,
}: {
  checkin: CheckinService;
  rateLimitsEnabled: boolean;
}): Router {
  const router = Router({ mergeParams: true });
  // A busy entrance scans a lot; this still stops brute-forcing codes.
  const scanLimiter = optionalLimiter(rateLimitsEnabled, {
    prefix: 'checkin-scan',
    windowMs: 60_000,
    max: 240,
  });
  const eventId = (req: { params: Record<string, unknown> }) => {
    const parsed = objectIdSchema.safeParse(req.params.eventId);
    return parsed.success ? parsed.data : '';
  };
  const actor = (req: Parameters<RequestHandler>[0]) => ({
    userId: requireAuth(req).userId,
    context: getRequestContext(req),
  });

  router.use(noStore);

  router.post(
    '/scan',
    authorize('checkin.scan'),
    scanLimiter,
    validate(
      {
        body: z.strictObject({
          code: z.string().trim().min(1).max(200),
          method: z.enum(['camera', 'manual_entry']).prefault('camera'),
        }),
      },
      async ({ body }, req, res) => {
        sendSuccess(req, res, {
          message: 'Ticket verified',
          data: await checkin.verify(requireOrganization(req), eventId(req), body, actor(req)),
        });
      },
    ),
  );

  router.get(
    '/stats',
    authorize('checkin.read', { allowSuspendedOrganization: true }),
    async (req, res) => {
      sendSuccess(req, res, {
        message: 'Check-in stats',
        data: await checkin.stats(requireOrganization(req), eventId(req)),
      });
    },
  );

  router.get(
    '/logs',
    authorize('checkin.read', { allowSuspendedOrganization: true }),
    validate({ query: paginationQuery(30) }, async ({ query }, req, res) => {
      const result = await checkin.logs(
        requireOrganization(req),
        eventId(req),
        query.page,
        query.limit,
      );
      sendSuccess(req, res, {
        message: 'Check-in log',
        data: result.items,
        pagination: result.pagination,
      });
    }),
  );

  router.get(
    '/attendees',
    authorize('checkin.read', { allowSuspendedOrganization: true }),
    validate(
      {
        query: paginationQuery(25).extend({
          q: optionalText(100),
          filter: z.enum(ATTENDEE_FILTERS).prefault('all'),
          ticketTypeId: objectIdSchema.optional(),
        }),
      },
      async ({ query }, req, res) => {
        const result = await checkin.attendees(requireOrganization(req), eventId(req), {
          q: query.q ?? undefined,
          filter: query.filter,
          ticketTypeId: query.ticketTypeId,
          page: query.page,
          limit: query.limit,
        });
        sendSuccess(req, res, {
          message: 'Attendees',
          data: result.items,
          pagination: result.pagination,
        });
      },
    ),
  );

  router.get(
    '/attendees/:ticketId',
    authorize('checkin.read', { allowSuspendedOrganization: true }),
    validate({ params: ticketParams }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Attendee',
        data: await checkin.attendeeDetail(requireOrganization(req), eventId(req), params.ticketId),
      });
    }),
  );

  router.post(
    '/attendees/:ticketId/check-in',
    authorize('checkin.scan'),
    validate({ params: ticketParams }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Manual check-in',
        data: await checkin.manualCheckIn(
          requireOrganization(req),
          eventId(req),
          params.ticketId,
          actor(req),
        ),
      });
    }),
  );

  router.post(
    '/attendees/:ticketId/reverse',
    authorize('checkin.scan'),
    validate(
      {
        params: ticketParams,
        body: z.strictObject({ reason: text(3, CHECKIN_REVERSAL_REASON_MAX) }),
      },
      async ({ params, body }, req, res) => {
        sendSuccess(req, res, {
          message: 'Check-in reversed',
          data: await checkin.reverse(
            requireOrganization(req),
            eventId(req),
            params.ticketId,
            body.reason,
            actor(req),
          ),
        });
      },
    ),
  );

  return router;
}
