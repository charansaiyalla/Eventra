import { Router } from 'express';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { authorize, requireOrganization } from '../../middleware/authorize.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';

import {
  cancelEventSchema,
  createEventSchema,
  eventParamsSchema,
  eventSlugParamsSchema,
  listEventsQuerySchema,
  updateEventSchema,
  versionBodySchema,
} from './events.schemas.js';
import type { EventsService } from './events.service.js';

/**
 * Organizer event management, mounted at `/organizations/:organizationId/events`
 * (after `authenticate`). Every handler authorizes against the caller's current
 * membership, and every query is scoped to the organization in the URL.
 */
export function createEventsRouter({ events }: { events: EventsService }): Router {
  const router = Router({ mergeParams: true });
  const read = authorize('event.read', { allowSuspendedOrganization: true });

  router.get(
    '/',
    read,
    validate({ query: listEventsQuerySchema }, async ({ query }, req, res) => {
      const { items, pagination } = await events.list(requireOrganization(req), query);
      sendSuccess(req, res, { message: 'Events', data: items, pagination });
    }),
  );

  router.post(
    '/',
    authorize('event.create'),
    validate({ body: createEventSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      const event = await events.create(
        requireOrganization(req),
        userId,
        body,
        getRequestContext(req),
      );
      sendSuccess(req, res, { statusCode: 201, message: 'Draft created', data: event });
    }),
  );

  router.get(
    '/by-slug/:slug',
    read,
    validate({ params: eventSlugParamsSchema }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Event',
        data: await events.getBySlug(requireOrganization(req), params.slug),
      });
    }),
  );

  router.get(
    '/:eventId',
    read,
    validate({ params: eventParamsSchema }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Event',
        data: await events.get(requireOrganization(req), params.eventId),
      });
    }),
  );

  router.get(
    '/:eventId/readiness',
    read,
    validate({ params: eventParamsSchema }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Publish readiness',
        data: await events.getReadiness(requireOrganization(req), params.eventId),
      });
    }),
  );

  router.patch(
    '/:eventId',
    authorize('event.update'),
    validate(
      { params: eventParamsSchema, body: updateEventSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: 'Event saved',
          data: await events.update(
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

  router.delete(
    '/:eventId',
    authorize('event.update'),
    validate({ params: eventParamsSchema }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      await events.remove(requireOrganization(req), userId, params.eventId, getRequestContext(req));
      sendSuccess(req, res, { message: 'Draft deleted', data: null });
    }),
  );

  router.post(
    '/:eventId/publish',
    authorize('event.publish'),
    validate(
      { params: eventParamsSchema, body: versionBodySchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: 'Event published',
          data: await events.publish(
            requireOrganization(req),
            userId,
            params.eventId,
            body.expectedVersion,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  router.post(
    '/:eventId/unpublish',
    authorize('event.publish'),
    validate({ params: eventParamsSchema }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Event moved back to draft',
        data: await events.unpublish(
          requireOrganization(req),
          userId,
          params.eventId,
          getRequestContext(req),
        ),
      });
    }),
  );

  router.post(
    '/:eventId/cancel',
    authorize('event.cancel'),
    validate(
      { params: eventParamsSchema, body: cancelEventSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: 'Event cancelled',
          data: await events.cancel(
            requireOrganization(req),
            userId,
            params.eventId,
            body.reason,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  router.post(
    '/:eventId/archive',
    authorize('event.update'),
    validate({ params: eventParamsSchema }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Event archived',
        data: await events.archive(
          requireOrganization(req),
          userId,
          params.eventId,
          getRequestContext(req),
        ),
      });
    }),
  );

  router.post(
    '/:eventId/duplicate',
    authorize('event.create'),
    validate({ params: eventParamsSchema }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        statusCode: 201,
        message: 'Event duplicated',
        data: await events.duplicate(
          requireOrganization(req),
          userId,
          params.eventId,
          getRequestContext(req),
        ),
      });
    }),
  );

  return router;
}
