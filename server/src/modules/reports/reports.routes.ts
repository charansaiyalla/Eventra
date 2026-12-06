import { REPORT_TYPES } from '@eventra/shared';
import { Router } from 'express';
import { z } from 'zod';

import { authorize, requireOrganization } from '../../middleware/authorize.middleware.js';
import { optionalLimiter } from '../../middleware/rate-limit.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { objectIdSchema } from '../../utils/schemas.js';
import { resolveRange } from '../studio/finance.service.js';

import type { ReportsService } from './reports.service.js';

/** Mounted at `/organizations/:organizationId/reports`. */
export function createReportsRouter({
  reports,
  rateLimitsEnabled,
}: {
  reports: ReportsService;
  rateLimitsEnabled: boolean;
}): Router {
  const router = Router({ mergeParams: true });
  const limiter = optionalLimiter(rateLimitsEnabled, {
    prefix: 'reports',
    windowMs: 60_000,
    max: 10,
  });

  router.get(
    '/',
    authorize('organization.read', { allowSuspendedOrganization: true }),
    (req, res) => {
      sendSuccess(req, res, {
        message: 'Reports',
        data: reports.available(requireOrganization(req)),
      });
    },
  );

  router.get(
    '/:type.csv',
    authorize('organization.read', { allowSuspendedOrganization: true }),
    limiter,
    validate(
      {
        params: z.object({ type: z.enum(REPORT_TYPES) }),
        query: z.object({
          from: z.coerce.date().optional(),
          to: z.coerce.date().optional(),
          eventId: objectIdSchema.optional(),
        }),
      },
      async ({ params, query }, req, res) => {
        const range = resolveRange(query.from, query.to);
        const csv = await reports.csv(requireOrganization(req), params.type, {
          ...range,
          eventId: query.eventId,
        });
        const day = (d: Date) => d.toISOString().slice(0, 10);
        res.set({
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="eventra-${params.type}-${day(range.from)}-to-${day(range.to)}.csv"`,
          'Cache-Control': 'private, no-store',
        });
        res.status(200).send(csv);
      },
    ),
  );

  return router;
}
