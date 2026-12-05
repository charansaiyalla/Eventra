import { Router } from 'express';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { authorize, requireOrganization } from '../../middleware/authorize.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';

import {
  createVenueSchema,
  listVenuesQuerySchema,
  updateVenueSchema,
  venueParamsSchema,
  venueStatusSchema,
} from './venues.schemas.js';
import type { VenuesService } from './venues.service.js';

/** Mounted at `/organizations/:organizationId/venues`. Venues are managed by event managers. */
export function createVenuesRouter({ venues }: { venues: VenuesService }): Router {
  const router = Router({ mergeParams: true });
  const read = authorize('event.read', { allowSuspendedOrganization: true });
  const manage = authorize('event.update');

  router.get(
    '/',
    read,
    validate({ query: listVenuesQuerySchema }, async ({ query }, req, res) => {
      const { items, pagination } = await venues.list(requireOrganization(req), query);
      sendSuccess(req, res, { message: 'Venues', data: items, pagination });
    }),
  );

  router.post(
    '/',
    manage,
    validate({ body: createVenueSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        statusCode: 201,
        message: 'Venue created',
        data: await venues.create(requireOrganization(req), userId, body, getRequestContext(req)),
      });
    }),
  );

  router.get(
    '/:venueId',
    read,
    validate({ params: venueParamsSchema }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Venue',
        data: await venues.get(requireOrganization(req), params.venueId),
      });
    }),
  );

  router.patch(
    '/:venueId',
    manage,
    validate(
      { params: venueParamsSchema, body: updateVenueSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: 'Venue updated',
          data: await venues.update(
            requireOrganization(req),
            userId,
            params.venueId,
            body,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  router.post(
    '/:venueId/status',
    manage,
    validate(
      { params: venueParamsSchema, body: venueStatusSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: body.isActive ? 'Venue activated' : 'Venue deactivated',
          data: await venues.setActive(
            requireOrganization(req),
            userId,
            params.venueId,
            body.isActive,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  router.delete(
    '/:venueId',
    manage,
    validate({ params: venueParamsSchema }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      await venues.remove(requireOrganization(req), userId, params.venueId, getRequestContext(req));
      sendSuccess(req, res, { message: 'Venue deleted', data: null });
    }),
  );

  return router;
}
