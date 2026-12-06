import { AI_MARKETING_KINDS, AI_TONES } from '@eventra/shared';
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
import { longText, objectIdSchema, optionalText, text } from '../../utils/schemas.js';
import { resolveRange } from '../studio/finance.service.js';

import type { AiFeaturesService } from './ai-features.service.js';
import type { AiService } from './ai.service.js';
import type { RecommendationsService } from './recommendations.service.js';

const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
};

const descriptionBody = z.strictObject({
  title: text(3, 150),
  category: optionalText(80),
  eventType: optionalText(80),
  audience: optionalText(300),
  location: optionalText(300),
  dateTime: optionalText(120),
  activities: optionalText(1_500, true),
  highlights: optionalText(1_500, true),
  tone: z.enum(AI_TONES),
  language: text(2, 40).prefault('English'),
  context: optionalText(2_000, true),
});

const marketingBody = z.strictObject({
  kind: z.enum(AI_MARKETING_KINDS),
  eventId: objectIdSchema.nullable().optional(),
  audience: optionalText(300),
  tone: z.enum(AI_TONES),
  platform: optionalText(50),
  objective: optionalText(500, true),
  variations: z.number().int().min(1).max(3).prefault(2),
});

/** Organizer AI tools, mounted at `/organizations/:organizationId/ai`. Drafts only — nothing is saved or sent. */
export function createOrganizerAiRouter({
  features,
  ai,
  rateLimitsEnabled,
}: {
  features: AiFeaturesService;
  ai: AiService;
  rateLimitsEnabled: boolean;
}): Router {
  const router = Router({ mergeParams: true });
  router.use(noStore);
  const burst = optionalLimiter(rateLimitsEnabled, { prefix: 'ai-org', windowMs: 60_000, max: 10 });

  router.get(
    '/usage',
    authorize('organization.read', { allowSuspendedOrganization: true }),
    async (req, res) => {
      sendSuccess(req, res, {
        message: 'AI usage',
        data: await ai.usageToday({
          userId: requireAuth(req).userId,
          organizationId: requireOrganization(req).organizationId,
        }),
      });
    },
  );

  router.post(
    '/event-description',
    authorize('event.update'),
    burst,
    validate({ body: descriptionBody }, async ({ body }, req, res) => {
      sendSuccess(req, res, {
        message: 'Draft generated — review before using',
        data: await features.eventDescription(requireOrganization(req), requireAuth(req).userId, {
          ...body,
          category: body.category ?? null,
          eventType: body.eventType ?? null,
          audience: body.audience ?? null,
          location: body.location ?? null,
          dateTime: body.dateTime ?? null,
          activities: body.activities ?? null,
          highlights: body.highlights ?? null,
          context: body.context ?? null,
        }),
      });
    }),
  );

  router.post(
    '/marketing',
    authorize('marketing.manage'),
    burst,
    validate({ body: marketingBody }, async ({ body }, req, res) => {
      sendSuccess(req, res, {
        message: 'Drafts generated — review before using',
        data: await features.marketingCopy(requireOrganization(req), requireAuth(req).userId, {
          ...body,
          audience: body.audience ?? null,
          platform: body.platform ?? null,
          objective: body.objective ?? null,
        }),
      });
    }),
  );

  router.post(
    '/insights',
    authorize('analytics.read', { allowSuspendedOrganization: true }),
    burst,
    validate(
      {
        body: z.strictObject({
          from: z.coerce.date().optional(),
          to: z.coerce.date().optional(),
          eventId: objectIdSchema.optional(),
          refresh: z.boolean().prefault(false),
        }),
      },
      async ({ body }, req, res) => {
        const range = resolveRange(body.from, body.to);
        sendSuccess(req, res, {
          message: 'Sales insights',
          data: await features.salesInsights(
            requireOrganization(req),
            requireAuth(req).userId,
            { ...range, eventId: body.eventId },
            body.refresh,
          ),
        });
      },
    ),
  );

  return router;
}

/**
 * Customer-facing: `/recommendations` (signed-in or not) and
 * `/support/assistant`. Authentication is optional; when present, only the
 * caller's own data is used.
 */
export function createCustomerAiRouter({
  features,
  recommendations,
  ai,
  authenticate,
  rateLimitsEnabled,
}: {
  features: AiFeaturesService;
  recommendations: RecommendationsService;
  ai: AiService;
  authenticate: RequestHandler;
  rateLimitsEnabled: boolean;
}): Router {
  const router = Router();
  const supportLimiter = optionalLimiter(rateLimitsEnabled, {
    prefix: 'ai-support',
    windowMs: 60_000,
    max: 10,
  });
  /** Authenticates when a bearer token is present; anonymous otherwise. */
  const maybeAuth: RequestHandler = (req, res, next) => {
    if (!req.get('authorization')) return next();
    authenticate(req, res, next);
  };

  router.get('/recommendations', maybeAuth, async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    sendSuccess(req, res, {
      message: 'Recommended events',
      data: await recommendations.forUser(req.auth?.userId ?? null),
    });
  });

  router.post(
    '/support/assistant',
    maybeAuth,
    supportLimiter,
    validate(
      { body: z.strictObject({ message: longText(2, 1_000) }) },
      async ({ body }, req, res) => {
        res.set('Cache-Control', 'private, no-store');
        sendSuccess(req, res, {
          message: 'Support answer',
          data: await features.support(req.auth?.userId ?? null, body.message),
        });
      },
    ),
  );

  router.get('/ai/usage/me', authenticate, async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    sendSuccess(req, res, {
      message: 'AI usage',
      data: await ai.usageToday({ userId: requireAuth(req).userId }),
    });
  });

  return router;
}

/** `/admin/ai-usage` — aggregate usage and estimated cost. */
export function createAdminAiRouter({
  ai,
  authenticate,
}: {
  ai: AiService;
  authenticate: RequestHandler;
}): Router {
  const router = Router();
  router.get(
    '/',
    authenticate,
    requirePlatformAdmin,
    validate(
      { query: z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() }) },
      async ({ query }, req, res) => {
        const range = resolveRange(query.from, query.to);
        res.set('Cache-Control', 'private, no-store');
        sendSuccess(req, res, {
          message: 'AI usage',
          data: await ai.adminUsage(range.from, range.to),
        });
      },
    ),
  );
  return router;
}
