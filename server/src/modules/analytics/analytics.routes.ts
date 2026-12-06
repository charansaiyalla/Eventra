import { createHash } from 'node:crypto';

import { Router, type Request } from 'express';
import { z } from 'zod';

import { authorize, requireOrganization } from '../../middleware/authorize.middleware.js';
import { optionalLimiter } from '../../middleware/rate-limit.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { objectIdSchema, slugSchema } from '../../utils/schemas.js';
import { resolveRange } from '../studio/finance.service.js';

import type { AnalyticsService } from './analytics.service.js';

/** Browsers asking not to be tracked are never counted. */
function optedOut(req: Request): boolean {
  return req.get('DNT') === '1' || req.get('Sec-GPC') === '1';
}

/**
 * The visitor key: the browser's random id (localStorage, no cookie) when
 * sent; otherwise a hash of IP + user agent, used only to derive the daily
 * pseudonym and never stored.
 */
function visitorKey(req: Request, visitorId: string | undefined): string {
  if (visitorId) return `v:${visitorId}`;
  return `h:${createHash('sha256')
    .update(`${req.ip ?? ''}|${req.get('user-agent') ?? ''}`)
    .digest('hex')}`;
}

export function createAnalyticsRouter({
  analytics,
  rateLimitsEnabled,
}: {
  analytics: AnalyticsService;
  rateLimitsEnabled: boolean;
}): Router {
  const router = Router();
  const beaconLimiter = optionalLimiter(rateLimitsEnabled, {
    prefix: 'event-views',
    windowMs: 60_000,
    max: 60,
  });

  router.post(
    '/events/:slug/views',
    beaconLimiter,
    validate(
      {
        params: z.object({ slug: slugSchema }),
        body: z.strictObject({ visitorId: z.uuid().optional() }).prefault({}),
      },
      async ({ params, body }, req, res) => {
        if (optedOut(req)) {
          sendSuccess(req, res, {
            statusCode: 202,
            message: 'Not tracked',
            data: { counted: false },
          });
          return;
        }
        const result = await analytics.trackView(params.slug, visitorKey(req, body.visitorId));
        sendSuccess(req, res, { statusCode: 202, message: 'View recorded', data: result });
      },
    ),
  );

  return router;
}

/** Organizer analytics, mounted at `/organizations/:organizationId`. */
export function createOrganizerAnalyticsRouter({
  analytics,
}: {
  analytics: AnalyticsService;
}): Router {
  const router = Router({ mergeParams: true });
  router.get(
    '/analytics',
    authorize('analytics.read', { allowSuspendedOrganization: true }),
    validate(
      {
        query: z.object({
          from: z.coerce.date().optional(),
          to: z.coerce.date().optional(),
          eventId: objectIdSchema.optional(),
        }),
      },
      async ({ query }, req, res) => {
        res.set('Cache-Control', 'private, no-store');
        const range = resolveRange(query.from, query.to);
        sendSuccess(req, res, {
          message: 'Analytics',
          data: await analytics.organizerAnalytics(requireOrganization(req), {
            ...range,
            eventId: query.eventId,
          }),
        });
      },
    ),
  );
  return router;
}
