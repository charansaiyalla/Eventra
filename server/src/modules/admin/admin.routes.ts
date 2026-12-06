import {
  ADMIN_REASON_MAX,
  EVENT_MODERATION_ACTIONS,
  EVENT_MODERATION_POLICIES,
  EVENT_REPORT_REASONS,
  EVENT_REVIEW_STATUSES,
  ORGANIZATION_VERIFICATION_DECISIONS,
  PLAN_LIMIT_KEYS,
  REVIEW_MODERATION_POLICIES,
  SUBSCRIPTION_STATUSES,
} from '@eventra/shared';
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
  objectIdSchema,
  optionalText,
  paginationQuery,
  queryBoolean,
  slugSchema,
  text,
} from '../../utils/schemas.js';

import type { AdminService } from './admin.service.js';
import type { EventModerationService } from './event-moderation.js';
import type { PlansService } from './plans.js';
import type { PlatformSettingsService } from './platform-settings.js';

interface Deps {
  admin: AdminService;
  moderation: EventModerationService;
  plans: PlansService;
  settings: PlatformSettingsService;
  authenticate: RequestHandler;
}

const reason = text(3, ADMIN_REASON_MAX);
const q = optionalText(100);
const id = (name: string) => z.object({ [name]: objectIdSchema });
const limitsSchema = z.strictObject(
  Object.fromEntries(
    PLAN_LIMIT_KEYS.map((k) => [k, z.number().int().min(0).max(1_000_000).nullable()]),
  ) as Record<(typeof PLAN_LIMIT_KEYS)[number], z.ZodNullable<z.ZodNumber>>,
);
const planBody = z.strictObject({
  key: z.string().regex(/^[a-z0-9_-]{2,30}$/, 'Use 2-30 lowercase letters, digits, - or _'),
  name: text(2, 60),
  description: optionalText(300),
  monthlyPrice: z.number().int().min(0).max(100_000_000),
  limits: limitsSchema,
  isActive: z.boolean().optional(),
});

/** `/admin/*` — super admins only (platformRole is re-read from the database on every request). */
export function createAdminRouter({
  admin,
  moderation,
  plans,
  settings,
  authenticate,
}: Deps): Router {
  const router = Router();
  router.use(authenticate, requirePlatformAdmin, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  const actor = (req: Parameters<RequestHandler>[0]) => requireAuth(req).userId;

  router.get('/dashboard', async (req, res) => {
    sendSuccess(req, res, { message: 'Admin dashboard', data: await admin.dashboard() });
  });

  // Users
  router.get(
    '/users',
    validate(
      {
        query: paginationQuery(25).extend({
          q,
          status: z.enum(['active', 'suspended', 'deactivated']).optional(),
          role: z.enum(['user', 'super_admin']).optional(),
        }),
      },
      async ({ query }, req, res) => {
        const result = await admin.listUsers({ ...query, q: query.q ?? undefined });
        sendSuccess(req, res, {
          message: 'Users',
          data: result.items,
          pagination: result.pagination,
        });
      },
    ),
  );
  router.get(
    '/users/:userId',
    validate({ params: id('userId') }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'User',
        data: await admin.userDetail(params.userId as string),
      });
    }),
  );
  router.post(
    '/users/:userId/suspend',
    validate(
      { params: id('userId'), body: z.strictObject({ reason }) },
      async ({ params, body }, req, res) => {
        sendSuccess(req, res, {
          message: 'User suspended',
          data: await admin.suspendUser(
            actor(req),
            params.userId as string,
            body.reason,
            getRequestContext(req),
          ),
        });
      },
    ),
  );
  router.post(
    '/users/:userId/reactivate',
    validate(
      { params: id('userId'), body: z.strictObject({ reason }) },
      async ({ params, body }, req, res) => {
        sendSuccess(req, res, {
          message: 'User reactivated',
          data: await admin.reactivateUser(
            actor(req),
            params.userId as string,
            body.reason,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  // Admin management
  router.get('/admins', async (req, res) => {
    sendSuccess(req, res, { message: 'Super admins', data: await admin.listAdmins() });
  });
  router.post(
    '/users/:userId/platform-role',
    validate(
      {
        params: id('userId'),
        body: z.strictObject({ role: z.enum(['user', 'super_admin']), reason }),
      },
      async ({ params, body }, req, res) => {
        sendSuccess(req, res, {
          message: 'Platform role updated',
          data: await admin.setPlatformRole(
            actor(req),
            params.userId as string,
            body.role,
            body.reason,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  // Organizations
  router.get(
    '/organizations',
    validate(
      {
        query: paginationQuery(25).extend({
          q,
          status: z.enum(['active', 'suspended']).optional(),
          verification: z.enum(['unverified', 'pending', 'verified', 'rejected']).optional(),
        }),
      },
      async ({ query }, req, res) => {
        const result = await admin.listOrganizations({ ...query, q: query.q ?? undefined });
        sendSuccess(req, res, {
          message: 'Organizations',
          data: result.items,
          pagination: result.pagination,
        });
      },
    ),
  );
  router.get(
    '/organizations/:organizationId',
    validate({ params: id('organizationId') }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Organization',
        data: await admin.organizationDetail(params.organizationId as string),
      });
    }),
  );
  router.post(
    '/organizations/:organizationId/verification',
    validate(
      {
        params: id('organizationId'),
        body: z.strictObject({
          decision: z.enum(ORGANIZATION_VERIFICATION_DECISIONS),
          message: optionalText(1000, true),
        }),
      },
      async ({ params, body }, req, res) => {
        sendSuccess(req, res, {
          message: 'Verification decided',
          data: await admin.decideVerification(
            actor(req),
            params.organizationId as string,
            body.decision,
            body.message ?? null,
            getRequestContext(req),
          ),
        });
      },
    ),
  );
  router.post(
    '/organizations/:organizationId/suspension',
    validate(
      {
        params: id('organizationId'),
        body: z.strictObject({ status: z.enum(['active', 'suspended']), reason }),
      },
      async ({ params, body }, req, res) => {
        sendSuccess(req, res, {
          message: 'Organization status updated',
          data: await admin.setOrganizationStatus(
            actor(req),
            params.organizationId as string,
            body.status,
            body.reason,
            getRequestContext(req),
          ),
        });
      },
    ),
  );
  router.put(
    '/organizations/:organizationId/subscription',
    validate(
      {
        params: id('organizationId'),
        body: z.strictObject({
          planId: objectIdSchema,
          status: z.enum(SUBSCRIPTION_STATUSES),
          trialEndsAt: z.coerce.date().nullable().optional(),
          currentPeriodEnd: z.coerce.date().nullable().optional(),
          note: optionalText(300),
        }),
      },
      async ({ params, body }, req, res) => {
        sendSuccess(req, res, {
          message: 'Subscription updated',
          data: await plans.setSubscription(
            actor(req),
            params.organizationId as string,
            { ...body, note: body.note ?? null },
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  // Event moderation
  router.get(
    '/moderation/events',
    validate(
      {
        query: paginationQuery(25).extend({
          q,
          status: z.enum(['draft', 'published', 'cancelled', 'archived']).optional(),
          reviewStatus: z.enum(EVENT_REVIEW_STATUSES).optional(),
          reported: queryBoolean.optional(),
          suspended: queryBoolean.optional(),
        }),
      },
      async ({ query }, req, res) => {
        const result = await moderation.list({ ...query, q: query.q ?? undefined });
        sendSuccess(req, res, {
          message: 'Events',
          data: result.items,
          pagination: result.pagination,
        });
      },
    ),
  );
  router.get(
    '/moderation/events/:eventId',
    validate({ params: id('eventId') }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Event',
        data: await moderation.detail(params.eventId as string),
      });
    }),
  );
  router.post(
    '/moderation/events/:eventId/actions',
    validate(
      {
        params: id('eventId'),
        body: z.strictObject({
          action: z.enum(EVENT_MODERATION_ACTIONS),
          note: optionalText(500, true),
        }),
      },
      async ({ params, body }, req, res) => {
        sendSuccess(req, res, {
          message: 'Moderation action applied',
          data: await moderation.act(
            actor(req),
            params.eventId as string,
            body.action,
            body.note ?? null,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  // Read-only oversight
  const page = paginationQuery(25);
  router.get(
    '/oversight/bookings',
    validate(
      { query: page.extend({ q, status: z.string().max(30).optional() }) },
      async ({ query }, req, res) => {
        const r = await admin.bookings({ ...query, q: query.q ?? undefined });
        sendSuccess(req, res, { message: 'Bookings', data: r.items, pagination: r.pagination });
      },
    ),
  );
  router.get(
    '/oversight/payments',
    validate(
      { query: page.extend({ status: z.string().max(30).optional() }) },
      async ({ query }, req, res) => {
        const r = await admin.payments(query);
        sendSuccess(req, res, { message: 'Payments', data: r.items, pagination: r.pagination });
      },
    ),
  );
  router.get(
    '/oversight/refunds',
    validate(
      { query: page.extend({ status: z.string().max(30).optional() }) },
      async ({ query }, req, res) => {
        const r = await admin.refunds(query);
        sendSuccess(req, res, { message: 'Refunds', data: r.items, pagination: r.pagination });
      },
    ),
  );
  router.get(
    '/oversight/tickets',
    validate(
      { query: page.extend({ q, status: z.string().max(30).optional() }) },
      async ({ query }, req, res) => {
        const r = await admin.tickets({ ...query, q: query.q ?? undefined });
        sendSuccess(req, res, { message: 'Tickets', data: r.items, pagination: r.pagination });
      },
    ),
  );
  router.get(
    '/oversight/checkins',
    validate(
      { query: page.extend({ result: z.string().max(30).optional() }) },
      async ({ query }, req, res) => {
        const r = await admin.checkins(query);
        sendSuccess(req, res, { message: 'Check-ins', data: r.items, pagination: r.pagination });
      },
    ),
  );
  router.get('/oversight/exceptions', async (req, res) => {
    sendSuccess(req, res, { message: 'Reconciliation exceptions', data: await admin.exceptions() });
  });

  // Plans
  router.get('/plans', async (req, res) => {
    sendSuccess(req, res, { message: 'Plans', data: await plans.listPlans() });
  });
  router.post(
    '/plans',
    validate({ body: planBody }, async ({ body }, req, res) => {
      sendSuccess(req, res, {
        statusCode: 201,
        message: 'Plan created',
        data: await plans.createPlan(
          actor(req),
          { ...body, description: body.description ?? null },
          getRequestContext(req),
        ),
      });
    }),
  );
  router.put(
    '/plans/:planId',
    validate({ params: id('planId'), body: planBody }, async ({ params, body }, req, res) => {
      sendSuccess(req, res, {
        message: 'Plan updated',
        data: await plans.updatePlan(
          actor(req),
          params.planId as string,
          { ...body, description: body.description ?? null },
          getRequestContext(req),
        ),
      });
    }),
  );

  // Settings
  router.get('/settings', async (req, res) => {
    sendSuccess(req, res, { message: 'Platform settings', data: await settings.get() });
  });
  router.patch(
    '/settings',
    validate(
      {
        body: z.strictObject({
          maintenanceMode: z.boolean().optional(),
          maintenanceMessage: optionalText(300),
          registrationOpen: z.boolean().optional(),
          eventModeration: z.enum(EVENT_MODERATION_POLICIES).optional(),
          reviewModeration: z.enum(REVIEW_MODERATION_POLICIES).optional(),
          features: z
            .strictObject({
              reviews: z.boolean().optional(),
              campaigns: z.boolean().optional(),
              analyticsTracking: z.boolean().optional(),
            })
            .optional(),
        }),
      },
      async ({ body }, req, res) => {
        sendSuccess(req, res, {
          message: 'Settings saved',
          data: await settings.update(actor(req), body, getRequestContext(req)),
        });
      },
    ),
  );

  // Audit log (read-only: there is no write endpoint)
  router.get(
    '/audit-logs',
    validate(
      {
        query: paginationQuery(50).extend({
          action: optionalText(80),
          actor: optionalText(254),
          organizationId: objectIdSchema.optional(),
          targetType: optionalText(40),
          targetId: optionalText(64),
          from: z.coerce.date().optional(),
          to: z.coerce.date().optional(),
        }),
      },
      async ({ query }, req, res) => {
        const r = await admin.auditLog({
          ...query,
          action: query.action ?? undefined,
          actor: query.actor ?? undefined,
          targetType: query.targetType ?? undefined,
          targetId: query.targetId ?? undefined,
        });
        sendSuccess(req, res, { message: 'Audit log', data: r.items, pagination: r.pagination });
      },
    ),
  );

  return router;
}

/** Public platform status (`/platform/status`) and event reports (`/events/:slug/report`). */
export function createPlatformRouter({
  settings,
  moderation,
  authenticate,
  rateLimitsEnabled,
}: {
  settings: PlatformSettingsService;
  moderation: EventModerationService;
  authenticate: RequestHandler;
  rateLimitsEnabled: boolean;
}): Router {
  const router = Router();
  router.get('/platform/status', async (req, res) => {
    res.set('Cache-Control', 'public, max-age=15');
    sendSuccess(req, res, { message: 'Platform status', data: await settings.status() });
  });
  router.post(
    '/events/:slug/report',
    authenticate,
    optionalLimiter(rateLimitsEnabled, { prefix: 'event-report', windowMs: 60_000, max: 5 }),
    validate(
      {
        params: z.object({ slug: slugSchema }),
        body: z.strictObject({
          reason: z.enum(EVENT_REPORT_REASONS),
          details: optionalText(1000, true),
        }),
      },
      async ({ params, body }, req, res) => {
        await moderation.report(
          requireAuth(req).userId,
          params.slug,
          body.reason,
          body.details ?? null,
        );
        sendSuccess(req, res, {
          message: 'Thanks, our team will review it',
          data: { reported: true },
        });
      },
    ),
  );
  return router;
}

/** Organizer side: `/organizations/:organizationId/...` */
export function createOrganizerPlatformRouter({
  moderation,
  plans,
}: {
  moderation: EventModerationService;
  plans: PlansService;
}): Router {
  const router = Router({ mergeParams: true });
  router.post(
    '/events/:eventId/submit-review',
    authorize('event.publish'),
    validate({ params: id('eventId') }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Submitted for review',
        data: await moderation.submitForReview(
          requireOrganization(req),
          requireAuth(req).userId,
          params.eventId as string,
          getRequestContext(req),
        ),
      });
    }),
  );
  router.get(
    '/entitlements',
    authorize('organization.read', { allowSuspendedOrganization: true }),
    async (req, res) => {
      sendSuccess(req, res, {
        message: 'Plan and limits',
        data: await plans.entitlements(requireOrganization(req).organizationId),
      });
    },
  );
  return router;
}
