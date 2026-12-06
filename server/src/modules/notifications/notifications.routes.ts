import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';
import { objectIdSchema, paginationQuery, queryBoolean } from '../../utils/schemas.js';

import type { NotificationsService } from './notifications.service.js';

const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
};

/** `/notifications/*`: the caller's own notifications and preferences only. */
export function createNotificationsRouter({
  notifications,
  authenticate,
}: {
  notifications: NotificationsService;
  authenticate: RequestHandler;
}): Router {
  const router = Router();
  router.use(authenticate, noStore);

  router.get(
    '/',
    validate(
      { query: paginationQuery(20).extend({ unread: queryBoolean.optional() }) },
      async ({ query }, req, res) => {
        const { userId } = requireAuth(req);
        const result = await notifications.list(
          userId,
          query.unread ?? false,
          query.page,
          query.limit,
        );
        sendSuccess(req, res, {
          message: 'Notifications',
          data: result.items,
          pagination: result.pagination,
        });
      },
    ),
  );

  router.get('/unread-count', async (req, res) => {
    const { userId } = requireAuth(req);
    sendSuccess(req, res, {
      message: 'Unread notifications',
      data: { count: await notifications.unreadCount(userId) },
    });
  });

  router.post('/read-all', async (req, res) => {
    const { userId } = requireAuth(req);
    sendSuccess(req, res, {
      message: 'All notifications marked as read',
      data: await notifications.markAllRead(userId),
    });
  });

  router.get('/preferences', async (req, res) => {
    const { userId } = requireAuth(req);
    sendSuccess(req, res, {
      message: 'Notification preferences',
      data: await notifications.preferences(userId),
    });
  });

  router.put(
    '/preferences',
    validate(
      {
        body: z.strictObject({
          email: z
            .strictObject({ marketing: z.boolean().optional(), reviews: z.boolean().optional() })
            .optional(),
          inApp: z.strictObject({ reviews: z.boolean().optional() }).optional(),
        }),
      },
      async ({ body }, req, res) => {
        const { userId } = requireAuth(req);
        const context = getRequestContext(req);
        sendSuccess(req, res, {
          message: 'Preferences saved',
          data: await notifications.updatePreferences(userId, body, {
            ipAddress: context.ipAddress,
            requestId: context.requestId,
          }),
        });
      },
    ),
  );

  router.post(
    '/:id/read',
    validate({ params: z.object({ id: objectIdSchema }) }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Notification marked as read',
        data: await notifications.markRead(userId, params.id),
      });
    }),
  );

  return router;
}
