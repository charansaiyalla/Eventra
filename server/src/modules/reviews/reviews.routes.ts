import { REVIEW_LIMITS, REVIEW_REPORT_REASONS, REVIEW_STATUSES } from '@eventra/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import {
  authorize,
  requireOrganization,
  requirePlatformAdmin,
} from '../../middleware/authorize.middleware.js';
import { optionalLimiter } from '../../middleware/rate-limit.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';
import {
  longText,
  objectIdSchema,
  optionalText,
  paginationQuery,
  queryBoolean,
  slugSchema,
} from '../../utils/schemas.js';

import type { ReviewsService } from './reviews.service.js';

const reviewBody = z.strictObject({
  rating: z.number().int().min(1).max(5),
  title: optionalText(REVIEW_LIMITS.titleMax),
  body: longText(REVIEW_LIMITS.bodyMin, REVIEW_LIMITS.bodyMax),
});

/** Public + customer review routes (`/events/:slug/reviews`, `/reviews/:id`). */
export function createReviewsRouter({
  reviews,
  authenticate,
  rateLimitsEnabled,
}: {
  reviews: ReviewsService;
  authenticate: RequestHandler;
  rateLimitsEnabled: boolean;
}): Router {
  const router = Router();
  const writeLimiter = optionalLimiter(rateLimitsEnabled, {
    prefix: 'reviews',
    windowMs: 60_000,
    max: 10,
  });
  const slugParams = z.object({ slug: slugSchema });
  const idParams = z.object({ id: objectIdSchema });

  router.get(
    '/events/:slug/reviews',
    validate(
      { params: slugParams, query: paginationQuery(10, 50) },
      async ({ params, query }, req, res) => {
        const { result, summary } = await reviews.listPublic(params.slug, query.page, query.limit);
        res.set('Cache-Control', 'public, max-age=60');
        sendSuccess(req, res, {
          message: 'Reviews',
          data: { items: result.items, summary },
          pagination: result.pagination,
        });
      },
    ),
  );

  router.get(
    '/events/:slug/reviews/me',
    authenticate,
    validate({ params: slugParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      res.set('Cache-Control', 'private, no-store');
      sendSuccess(req, res, {
        message: 'Your review',
        data: await reviews.myState(userId, params.slug),
      });
    }),
  );

  router.post(
    '/events/:slug/reviews',
    authenticate,
    writeLimiter,
    validate({ params: slugParams, body: reviewBody }, async ({ params, body }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        statusCode: 201,
        message: 'Review submitted',
        data: await reviews.create(userId, params.slug, body, getRequestContext(req)),
      });
    }),
  );

  router.patch(
    '/reviews/:id',
    authenticate,
    writeLimiter,
    validate({ params: idParams, body: reviewBody }, async ({ params, body }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Review updated',
        data: await reviews.update(userId, params.id, body),
      });
    }),
  );

  router.delete(
    '/reviews/:id',
    authenticate,
    validate({ params: idParams }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      await reviews.remove(userId, params.id);
      sendSuccess(req, res, { message: 'Review deleted', data: { deleted: true } });
    }),
  );

  router.post(
    '/reviews/:id/report',
    authenticate,
    writeLimiter,
    validate(
      { params: idParams, body: z.strictObject({ reason: z.enum(REVIEW_REPORT_REASONS) }) },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        await reviews.report(userId, params.id, body.reason);
        sendSuccess(req, res, {
          message: 'Thanks, a moderator will look at it',
          data: { reported: true },
        });
      },
    ),
  );

  return router;
}

/** Organizer read-only list, mounted at `/organizations/:organizationId`. */
export function createOrganizerReviewsRouter({ reviews }: { reviews: ReviewsService }): Router {
  const router = Router({ mergeParams: true });
  router.get(
    '/events/:eventId/reviews',
    authorize('event.read', { allowSuspendedOrganization: true }),
    validate(
      { params: z.object({ eventId: objectIdSchema }), query: paginationQuery(20) },
      async ({ params, query }, req, res) => {
        const result = await reviews.listForOrganizer(
          requireOrganization(req),
          params.eventId,
          query.page,
          query.limit,
        );
        sendSuccess(req, res, {
          message: 'Event reviews',
          data: { items: result.items, summary: result.summary },
          pagination: result.pagination,
        });
      },
    ),
  );
  return router;
}

/** Super-admin moderation, mounted at `/admin/reviews`. */
export function createAdminReviewsRouter({
  reviews,
  authenticate,
}: {
  reviews: ReviewsService;
  authenticate: RequestHandler;
}): Router {
  const router = Router();
  router.use(authenticate, requirePlatformAdmin);

  router.get(
    '/',
    validate(
      {
        query: paginationQuery(25).extend({
          status: z.enum(REVIEW_STATUSES).optional(),
          reported: queryBoolean.optional(),
        }),
      },
      async ({ query }, req, res) => {
        const result = await reviews.moderationQueue(query);
        sendSuccess(req, res, {
          message: 'Reviews',
          data: result.items,
          pagination: result.pagination,
        });
      },
    ),
  );

  router.post(
    '/:id/moderate',
    validate(
      {
        params: z.object({ id: objectIdSchema }),
        body: z.strictObject({
          status: z.enum(['published', 'hidden', 'rejected']),
          note: optionalText(REVIEW_LIMITS.noteMax, true),
        }),
      },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: 'Review moderated',
          data: await reviews.moderate(
            userId,
            params.id,
            body.status,
            body.note ?? null,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  return router;
}
