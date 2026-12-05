import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { slugSchema } from '../../utils/schemas.js';
import { discoveryQuerySchema } from '../discovery/discovery.js';

import type { EventSearchService } from './event-search.service.js';

const cache: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
  next();
};

/** `/events`: public search and event pages. */
export function createPublicEventsRouter({ search }: { search: EventSearchService }): Router {
  const router = Router();
  router.use(cache);

  router.get(
    '/',
    validate({ query: discoveryQuerySchema }, async ({ query }, req, res) => {
      const { items, pagination } = await search.search(query);
      sendSuccess(req, res, { message: 'Events', data: items, pagination });
    }),
  );

  router.get(
    '/:slug',
    validate({ params: z.object({ slug: slugSchema }) }, async ({ params }, req, res) => {
      // Availability changes quickly; don't let shared caches hold event pages.
      res.set('Cache-Control', 'no-store');
      sendSuccess(req, res, { message: 'Event', data: await search.detail(params.slug) });
    }),
  );

  return router;
}

/** `/organizers`: public organizer profiles. */
export function createOrganizersRouter({ search }: { search: EventSearchService }): Router {
  const router = Router();
  router.use(cache);
  router.get(
    '/:slug',
    validate(
      {
        params: z.object({ slug: slugSchema }),
        query: z.object({ limit: z.coerce.number().int().min(1).max(48).prefault(12) }),
      },
      async ({ params, query }, req, res) => {
        sendSuccess(req, res, {
          message: 'Organizer',
          data: await search.organizer(params.slug, query.limit),
        });
      },
    ),
  );
  return router;
}
