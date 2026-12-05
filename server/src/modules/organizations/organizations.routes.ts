import { Router, type RequestHandler } from 'express';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import {
  authorize,
  requireOrganization,
  requirePlatformAdmin,
} from '../../middleware/authorize.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';

import {
  createOrganizationSchema,
  imageKindParamsSchema,
  imageSchema,
  organizationIdParamsSchema,
  organizationStatusSchema,
  reviewVerificationSchema,
  slugParamsSchema,
  submitVerificationSchema,
  updateOrganizationSchema,
  updateSettingsSchema,
} from './organizations.schemas.js';
import type { OrganizationsService } from './organizations.service.js';

interface Deps {
  organizations: OrganizationsService;
  authenticate: RequestHandler;
}

/** `/organizations`: creation, "my organizations" and organization-scoped profile/settings. */
export function createOrganizationsRouter({ organizations, authenticate }: Deps): Router {
  const router = Router();

  // Public profile (respects the organization's visibility setting).
  router.get(
    '/public/:slug',
    validate({ params: slugParamsSchema }, async ({ params }, req, res) => {
      sendSuccess(req, res, {
        message: 'Organization',
        data: await organizations.publicProfile(params.slug),
      });
    }),
  );

  router.use(authenticate);

  router.get('/', async (req, res) => {
    const { userId } = requireAuth(req);
    sendSuccess(req, res, {
      message: 'Your organizations',
      data: await organizations.listForUser(userId),
    });
  });

  router.post(
    '/',
    validate({ body: createOrganizationSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      const created = await organizations.create(userId, body, getRequestContext(req));
      sendSuccess(req, res, { statusCode: 201, message: 'Organization created', data: created });
    }),
  );

  router.get(
    '/:organizationId',
    authorize('organization.read', { allowSuspendedOrganization: true }),
    async (req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Organization',
        data: await organizations.get(requireOrganization(req), userId),
      });
    },
  );

  router.patch(
    '/:organizationId',
    authorize('organization.update'),
    validate({ body: updateOrganizationSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      const updated = await organizations.update(
        requireOrganization(req),
        userId,
        body,
        getRequestContext(req),
      );
      sendSuccess(req, res, { message: 'Organization updated', data: updated });
    }),
  );

  router.patch(
    '/:organizationId/settings',
    authorize('organization.settings.manage'),
    validate({ body: updateSettingsSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      const updated = await organizations.updateSettings(
        requireOrganization(req),
        userId,
        body,
        getRequestContext(req),
      );
      sendSuccess(req, res, { message: 'Settings saved', data: updated });
    }),
  );

  router.post(
    '/:organizationId/images/upload-signature',
    authorize('organization.update'),
    (req, res) => {
      sendSuccess(req, res, {
        message: 'Upload signature',
        data: organizations.imageUploadSignature(requireOrganization(req)),
      });
    },
  );

  router.put(
    '/:organizationId/images/:kind',
    authorize('organization.update'),
    validate(
      { params: imageKindParamsSchema, body: imageSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        const kind = params.kind === 'logo' ? 'logo' : 'coverImage';
        const updated = await organizations.setImage(
          requireOrganization(req),
          userId,
          kind,
          body,
          getRequestContext(req),
        );
        sendSuccess(req, res, { message: 'Image updated', data: updated });
      },
    ),
  );

  router.delete(
    '/:organizationId/images/:kind',
    authorize('organization.update'),
    validate({ params: imageKindParamsSchema }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      const kind = params.kind === 'logo' ? 'logo' : 'coverImage';
      const updated = await organizations.setImage(
        requireOrganization(req),
        userId,
        kind,
        null,
        getRequestContext(req),
      );
      sendSuccess(req, res, { message: 'Image removed', data: updated });
    }),
  );

  router.post(
    '/:organizationId/verification',
    authorize('organization.settings.manage'),
    validate({ body: submitVerificationSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      const updated = await organizations.submitVerification(
        requireOrganization(req),
        userId,
        body,
        getRequestContext(req),
      );
      sendSuccess(req, res, { message: 'Verification submitted', data: updated });
    }),
  );

  return router;
}

/**
 * `/admin/organizations`: review foundation for platform administrators
 * (`platformRole: super_admin`). The Super Admin interface comes later.
 */
export function createAdminOrganizationsRouter({ organizations, authenticate }: Deps): Router {
  const router = Router();
  router.use(authenticate, requirePlatformAdmin);

  router.post(
    '/:organizationId/verification/review',
    validate(
      { params: organizationIdParamsSchema, body: reviewVerificationSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        const result = await organizations.reviewVerification(
          params.organizationId,
          userId,
          body,
          getRequestContext(req),
        );
        sendSuccess(req, res, { message: 'Verification reviewed', data: result });
      },
    ),
  );

  router.post(
    '/:organizationId/status',
    validate(
      { params: organizationIdParamsSchema, body: organizationStatusSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        const result = await organizations.setStatus(
          params.organizationId,
          userId,
          body.status,
          getRequestContext(req),
        );
        sendSuccess(req, res, { message: 'Organization status updated', data: result });
      },
    ),
  );

  return router;
}
