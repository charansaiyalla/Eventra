import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { objectIdSchema, paginationQuery } from '../../utils/schemas.js';

import type { DashboardService } from './dashboard.service.js';
import type { WishlistService } from './wishlist.service.js';

const eventIdParams = z.object({ eventId: objectIdSchema });
const statusQuery = z.object({
  eventIds: z
    .string()
    .max(50 * 25)
    .transform((value) => value.split(',').filter(Boolean))
    .pipe(z.array(objectIdSchema).max(50)),
});

/**
 * Mounted at `/users/me` (after `authenticate`). Everything is scoped to the
 * authenticated user; there is no way to address another user's data.
 */
export function createCustomerRouter({
  wishlist,
  dashboard,
  authenticate,
}: {
  wishlist: WishlistService;
  dashboard: DashboardService;
  authenticate: RequestHandler;
}): Router {
  const router = Router();
  const noStore: RequestHandler = (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  };
  // Per route (not router.use): other /users/me/* requests fall through untouched.
  const guard = [authenticate, noStore];

  router.get('/dashboard', ...guard, async (req, res) => {
    const { userId } = requireAuth(req);
    sendSuccess(req, res, { message: 'Dashboard', data: await dashboard.get(userId) });
  });

  router.get(
    '/wishlist',
    ...guard,
    validate({ query: paginationQuery(12, 50) }, async ({ query }, req, res) => {
      const { userId } = requireAuth(req);
      const { items, pagination } = await wishlist.list(userId, query.page, query.limit);
      sendSuccess(req, res, { message: 'Wishlist', data: items, pagination });
    }),
  );

  router.get(
    '/wishlist/status',
    ...guard,
    validate({ query: statusQuery }, async ({ query }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Wishlist status',
        data: await wishlist.status(userId, query.eventIds),
      });
    }),
  );

  router.put(
    '/wishlist/:eventId',
    ...guard,
    validate({ params: eventIdParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      const result = await wishlist.add(userId, params.eventId);
      sendSuccess(req, res, {
        statusCode: result.created ? 201 : 200,
        message: 'Saved',
        data: result,
      });
    }),
  );

  router.delete(
    '/wishlist/:eventId',
    ...guard,
    validate({ params: eventIdParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Removed',
        data: await wishlist.remove(userId, params.eventId),
      });
    }),
  );

  return router;
}
