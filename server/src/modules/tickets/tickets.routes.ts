import { Router } from 'express';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { authorize, requireOrganization } from '../../middleware/authorize.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';

import {
  createTicketSchema,
  eventTicketsParamsSchema,
  reorderTicketsSchema,
  ticketParamsSchema,
  ticketStatusSchema,
  updateTicketSchema,
} from './tickets.schemas.js';
import type { TicketsService } from './tickets.service.js';

/** Mounted at `/organizations/:organizationId/events/:eventId/tickets`. */
export function createTicketsRouter({ tickets }: { tickets: TicketsService }): Router {
  const router = Router({ mergeParams: true });
  const read = authorize('ticket.read', { allowSuspendedOrganization: true });
  const manage = authorize('ticket.manage');

  router.get(
    '/',
    read,
    validate({ params: eventTicketsParamsSchema }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Ticket types',
        data: await tickets.list(requireOrganization(req), params.eventId),
      });
    }),
  );

  router.post(
    '/',
    manage,
    validate(
      { params: eventTicketsParamsSchema, body: createTicketSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          statusCode: 201,
          message: 'Ticket type created',
          data: await tickets.create(
            requireOrganization(req),
            userId,
            params.eventId,
            body,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  router.put(
    '/order',
    manage,
    validate(
      { params: eventTicketsParamsSchema, body: reorderTicketsSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: 'Ticket types reordered',
          data: await tickets.reorder(
            requireOrganization(req),
            userId,
            params.eventId,
            body.ids,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  router.get(
    '/:ticketId',
    read,
    validate({ params: ticketParamsSchema }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Ticket type',
        data: await tickets.get(requireOrganization(req), params.eventId, params.ticketId),
      });
    }),
  );

  router.patch(
    '/:ticketId',
    manage,
    validate(
      { params: ticketParamsSchema, body: updateTicketSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: 'Ticket type updated',
          data: await tickets.update(
            requireOrganization(req),
            userId,
            params.eventId,
            params.ticketId,
            body,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  router.post(
    '/:ticketId/status',
    manage,
    validate(
      { params: ticketParamsSchema, body: ticketStatusSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: body.status === 'active' ? 'Ticket type activated' : 'Ticket type deactivated',
          data: await tickets.setStatus(
            requireOrganization(req),
            userId,
            params.eventId,
            params.ticketId,
            body.status,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  router.delete(
    '/:ticketId',
    manage,
    validate({ params: ticketParamsSchema }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      await tickets.remove(
        requireOrganization(req),
        userId,
        params.eventId,
        params.ticketId,
        getRequestContext(req),
      );
      sendSuccess(req, res, { message: 'Ticket type deleted', data: null });
    }),
  );

  return router;
}
