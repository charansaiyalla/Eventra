import { cityKey } from '@eventra/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { requirePlatformAdmin } from '../../middleware/authorize.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';
import { objectIdSchema, slugSchema, text } from '../../utils/schemas.js';
import type { CategoriesService } from '../catalog/categories.service.js';

import type { MarketplaceService } from './marketplace.service.js';

const limitQuery = (max: number, fallback: number) =>
  z.object({ limit: z.coerce.number().int().min(1).max(max).prefault(fallback) });

/** Public pages may be cached briefly by browsers and CDNs. */
const cache: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
  next();
};

/** `/marketplace`: public, read-only feeds for the homepage and discovery pages. */
export function createMarketplaceRouter({
  marketplace,
  categories,
}: {
  marketplace: MarketplaceService;
  categories: CategoriesService;
}): Router {
  const router = Router();
  router.use(cache);

  router.get('/home', async (req, res) => {
    sendSuccess(req, res, { message: 'Marketplace', data: await marketplace.home() });
  });

  router.get(
    '/events/featured',
    validate({ query: limitQuery(24, 6) }, async ({ query }, req, res) => {
      sendSuccess(req, res, {
        message: 'Featured events',
        data: await marketplace.featured(query.limit),
      });
    }),
  );

  router.get(
    '/events/trending',
    validate({ query: limitQuery(24, 8) }, async ({ query }, req, res) => {
      sendSuccess(req, res, {
        message: 'Trending events',
        data: await marketplace.trending(query.limit),
      });
    }),
  );

  router.get(
    '/events/upcoming',
    validate(
      {
        query: limitQuery(48, 12).extend({
          city: text(1, 80).optional(),
          category: slugSchema.optional(),
        }),
      },
      async ({ query }, req, res) => {
        sendSuccess(req, res, {
          message: 'Upcoming events',
          data: await marketplace.upcoming(query.limit, new Date(), {
            cityKey: query.city ? cityKey(query.city) : undefined,
            categoryIds: query.category
              ? await categories.resolveFilter(query.category)
              : undefined,
          }),
        });
      },
    ),
  );

  router.get(
    '/cities',
    validate({ query: limitQuery(24, 24) }, async ({ query }, req, res) => {
      sendSuccess(req, res, { message: 'Cities', data: await marketplace.cities(query.limit) });
    }),
  );

  router.get(
    '/organizers',
    validate({ query: limitQuery(12, 6) }, async ({ query }, req, res) => {
      sendSuccess(req, res, {
        message: 'Organizers',
        data: await marketplace.organizers(query.limit),
      });
    }),
  );

  return router;
}

/** `/admin/events`: platform curation. */
export function createAdminEventsRouter({
  marketplace,
  authenticate,
}: {
  marketplace: MarketplaceService;
  authenticate: RequestHandler;
}): Router {
  const router = Router();
  router.use(authenticate, requirePlatformAdmin);
  router.post(
    '/:eventId/feature',
    validate(
      {
        params: z.object({ eventId: objectIdSchema }),
        body: z.strictObject({ isFeatured: z.boolean() }),
      },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: body.isFeatured ? 'Event featured' : 'Event no longer featured',
          data: await marketplace.setFeatured(
            userId,
            params.eventId,
            body.isFeatured,
            getRequestContext(req),
          ),
        });
      },
    ),
  );
  return router;
}
