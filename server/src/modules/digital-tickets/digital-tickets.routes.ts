import {
  ISSUED_TICKET_STATUSES,
  MY_TICKET_FILTERS,
  TICKET_REVOCATION_REASON_MAX,
} from '@eventra/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { authorize, requireOrganization } from '../../middleware/authorize.middleware.js';
import { optionalLimiter } from '../../middleware/rate-limit.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';
import { objectIdSchema, optionalText, paginationQuery, text } from '../../utils/schemas.js';

import type { IssuedTicketsService } from './issued-tickets.service.js';

/** A ticket is addressed by its Mongo id or its public ticketId (TKT-XXXXXXXXXX). */
const ticketRef = z.string().trim().max(40);
const refParams = z.object({ ticketRef });

const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
};

function sendPdf(res: Parameters<RequestHandler>[1], file: { filename: string; buffer: Buffer }) {
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${file.filename}"`,
    'Content-Length': String(file.buffer.length),
    'Cache-Control': 'private, no-store',
  });
  res.status(200).end(file.buffer);
}

/** Customer side: `/tickets/*` and `/bookings/:bookingId/tickets*`. Owner-only. */
export function createMyTicketsRouter({
  tickets,
  authenticate,
  rateLimitsEnabled,
}: {
  tickets: IssuedTicketsService;
  authenticate: RequestHandler;
  rateLimitsEnabled: boolean;
}): Router {
  const router = Router();
  // PDFs and QR renders cost CPU: bound them per user/IP.
  const renderLimiter = optionalLimiter(rateLimitsEnabled, {
    prefix: 'ticket-render',
    windowMs: 60_000,
    max: 30,
  });

  router.get(
    '/tickets',
    authenticate,
    noStore,
    validate(
      {
        query: paginationQuery().extend({
          filter: z.enum(MY_TICKET_FILTERS).prefault('upcoming'),
        }),
      },
      async ({ query }, req, res) => {
        const { userId } = requireAuth(req);
        const result = await tickets.listMine(userId, query.filter, query.page, query.limit);
        sendSuccess(req, res, {
          message: 'Tickets',
          data: result.items,
          pagination: result.pagination,
        });
      },
    ),
  );

  router.get(
    '/tickets/:ticketRef',
    authenticate,
    noStore,
    validate({ params: refParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Ticket',
        data: await tickets.getMine(userId, params.ticketRef),
      });
    }),
  );

  router.get(
    '/tickets/:ticketRef/status',
    authenticate,
    noStore,
    validate({ params: refParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Ticket status',
        data: await tickets.statusOf(userId, params.ticketRef),
      });
    }),
  );

  router.get(
    '/tickets/:ticketRef/qr',
    authenticate,
    noStore,
    renderLimiter,
    validate({ params: refParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Ticket code',
        data: await tickets.qr(userId, params.ticketRef),
      });
    }),
  );

  // Re-renders the code image (same credential): e.g. after a damaged printout.
  router.post(
    '/tickets/:ticketRef/qr/regenerate',
    authenticate,
    noStore,
    renderLimiter,
    validate({ params: refParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Ticket code regenerated',
        data: await tickets.qr(userId, params.ticketRef),
      });
    }),
  );

  router.get(
    '/tickets/:ticketRef/pdf',
    authenticate,
    renderLimiter,
    validate({ params: refParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendPdf(res, await tickets.pdf(userId, { ticketRef: params.ticketRef }));
    }),
  );

  router.get(
    '/bookings/:bookingId/tickets',
    authenticate,
    noStore,
    validate({ params: z.object({ bookingId: objectIdSchema }) }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Booking tickets',
        data: await tickets.listForBooking(userId, params.bookingId),
      });
    }),
  );

  router.get(
    '/bookings/:bookingId/tickets.pdf',
    authenticate,
    renderLimiter,
    validate({ params: z.object({ bookingId: objectIdSchema }) }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendPdf(res, await tickets.pdf(userId, { bookingId: params.bookingId }));
    }),
  );

  return router;
}

/** Organizer side, mounted at `/organizations/:organizationId`. */
export function createOrganizerTicketsRouter({
  tickets,
}: {
  tickets: IssuedTicketsService;
}): Router {
  const router = Router({ mergeParams: true });

  router.get(
    '/issued-tickets',
    authorize('booking.read', { allowSuspendedOrganization: true }),
    validate(
      {
        query: paginationQuery().extend({
          eventId: objectIdSchema.optional(),
          status: z.enum(ISSUED_TICKET_STATUSES).optional(),
          q: optionalText(100),
        }),
      },
      async ({ query }, req, res) => {
        const result = await tickets.listForOrganization(requireOrganization(req), {
          eventId: query.eventId,
          status: query.status,
          q: query.q ?? undefined,
          page: query.page,
          limit: query.limit,
        });
        sendSuccess(req, res, {
          message: 'Issued tickets',
          data: result.items,
          pagination: result.pagination,
        });
      },
    ),
  );

  router.post(
    '/issued-tickets/:ticketId/revoke',
    authorize('booking.manage'),
    validate(
      {
        params: z.object({ ticketId: z.string().regex(/^TKT-[A-Z0-9]{10}$/, 'Invalid ticket ID') }),
        body: z.strictObject({ reason: text(3, TICKET_REVOCATION_REASON_MAX) }),
      },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: 'Ticket revoked',
          data: await tickets.revoke(
            requireOrganization(req),
            userId,
            params.ticketId,
            body.reason,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  return router;
}
