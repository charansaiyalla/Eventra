import { CAMPAIGN_AUDIENCES, CAMPAIGN_LIMITS } from '@eventra/shared';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { authorize, requireOrganization } from '../../middleware/authorize.middleware.js';
import { optionalLimiter } from '../../middleware/rate-limit.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';
import { longText, objectIdSchema, paginationQuery, text } from '../../utils/schemas.js';

import type { MarketingService } from './marketing.service.js';

const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
};

const campaignBody = z.strictObject({
  name: text(2, 100),
  subject: text(3, CAMPAIGN_LIMITS.subjectMax),
  body: longText(10, CAMPAIGN_LIMITS.bodyMax),
  audience: z.enum(CAMPAIGN_AUDIENCES),
  eventId: objectIdSchema.nullable().optional(),
});
const idParams = z.object({ campaignId: objectIdSchema });

/** Organizer marketing, mounted at `/organizations/:organizationId/marketing`. */
export function createMarketingRouter({ marketing }: { marketing: MarketingService }): Router {
  const router = Router({ mergeParams: true });
  router.use(noStore);
  const read = authorize('marketing.manage', { allowSuspendedOrganization: true });
  const write = authorize('marketing.manage');

  router.get('/coupons', read, async (req, res) => {
    sendSuccess(req, res, {
      message: 'Coupon performance',
      data: await marketing.couponPerformance(requireOrganization(req)),
    });
  });

  router.get(
    '/campaigns',
    read,
    validate({ query: paginationQuery(20) }, async ({ query }, req, res) => {
      const result = await marketing.list(requireOrganization(req), query.page, query.limit);
      sendSuccess(req, res, {
        message: 'Campaigns',
        data: result.items,
        pagination: result.pagination,
      });
    }),
  );

  router.post(
    '/campaigns',
    write,
    validate({ body: campaignBody }, async ({ body }, req, res) => {
      sendSuccess(req, res, {
        statusCode: 201,
        message: 'Campaign created',
        data: await marketing.create(requireOrganization(req), requireAuth(req).userId, body),
      });
    }),
  );

  router.get(
    '/campaigns/:campaignId',
    read,
    validate({ params: idParams }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Campaign',
        data: await marketing.get(requireOrganization(req), params.campaignId),
      });
    }),
  );

  router.patch(
    '/campaigns/:campaignId',
    write,
    validate({ params: idParams, body: campaignBody }, async ({ params, body }, req, res) => {
      sendSuccess(req, res, {
        message: 'Campaign updated',
        data: await marketing.update(requireOrganization(req), params.campaignId, body),
      });
    }),
  );

  router.get(
    '/campaigns/:campaignId/preview',
    read,
    validate({ params: idParams }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Campaign preview',
        data: await marketing.preview(
          requireOrganization(req),
          requireAuth(req).userId,
          params.campaignId,
        ),
      });
    }),
  );

  router.post(
    '/campaigns/:campaignId/send',
    write,
    validate(
      {
        params: idParams,
        body: z.strictObject({
          confirm: z.literal(true),
          expectedRecipients: z.number().int().min(0),
        }),
      },
      async ({ params, body }, req, res) => {
        sendSuccess(req, res, {
          message: 'Campaign sending',
          data: await marketing.send(
            requireOrganization(req),
            requireAuth(req).userId,
            params.campaignId,
            body.expectedRecipients,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  router.post(
    '/campaigns/:campaignId/cancel',
    write,
    validate({ params: idParams }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Campaign cancelled',
        data: await marketing.cancel(
          requireOrganization(req),
          requireAuth(req).userId,
          params.campaignId,
        ),
      });
    }),
  );

  return router;
}

/** Public one-click unsubscribe (`/marketing/unsubscribe`). The signed token is the proof. */
export function createUnsubscribeRouter({
  marketing,
  rateLimitsEnabled,
}: {
  marketing: MarketingService;
  rateLimitsEnabled: boolean;
}): Router {
  const router = Router();
  const limiter = optionalLimiter(rateLimitsEnabled, {
    prefix: 'unsubscribe',
    windowMs: 60_000,
    max: 20,
  });
  const token = z.string().min(10).max(300);

  router.get(
    '/unsubscribe',
    limiter,
    validate({ query: z.object({ token }) }, async ({ query }, req, res) => {
      sendSuccess(req, res, {
        message: 'Unsubscribe',
        data: await marketing.unsubscribeInfo(query.token),
      });
    }),
  );
  router.post(
    '/unsubscribe',
    limiter,
    validate({ body: z.strictObject({ token }) }, async ({ body }, req, res) => {
      sendSuccess(req, res, {
        message: 'Unsubscribed',
        data: await marketing.unsubscribe(body.token),
      });
    }),
  );
  return router;
}
