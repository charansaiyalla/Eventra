import { Router } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { authorize, requireOrganization } from '../../middleware/authorize.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';
import { objectIdSchema, optionalText } from '../../utils/schemas.js';

import type { EventMediaService } from './event-media.service.js';
import { MAX_GALLERY_IMAGES } from './event-media.service.js';

const params = z.object({ eventId: objectIdSchema });
const imageParams = z.object({ eventId: objectIdSchema, imageId: objectIdSchema });
const signatureBody = z.strictObject({ kind: z.enum(['cover', 'gallery']) });
const attachBody = z.strictObject({
  publicId: z.string().min(1).max(255),
  alt: optionalText(200),
});
const altBody = z.strictObject({ alt: optionalText(200).transform((value) => value ?? null) });
const orderBody = z.strictObject({ ids: z.array(objectIdSchema).max(MAX_GALLERY_IMAGES) });

/** Mounted at `/organizations/:organizationId/events/:eventId/media`. */
export function createEventMediaRouter({ media }: { media: EventMediaService }): Router {
  const router = Router({ mergeParams: true });
  router.use(authorize('event.update'));

  router.post(
    '/upload-signature',
    validate({ params, body: signatureBody }, async ({ params: p, body }, req, res) => {
      sendSuccess(req, res, {
        message: 'Upload signature',
        data: await media.uploadSignature(requireOrganization(req), p.eventId, body.kind),
      });
    }),
  );

  router.put(
    '/cover',
    validate({ params, body: attachBody }, async ({ params: p, body }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Cover image updated',
        data: await media.setCover(
          requireOrganization(req),
          userId,
          p.eventId,
          body,
          getRequestContext(req),
        ),
      });
    }),
  );

  router.delete(
    '/cover',
    validate({ params }, async ({ params: p }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Cover image removed',
        data: await media.removeCover(
          requireOrganization(req),
          userId,
          p.eventId,
          getRequestContext(req),
        ),
      });
    }),
  );

  router.post(
    '/gallery',
    validate({ params, body: attachBody }, async ({ params: p, body }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        statusCode: 201,
        message: 'Image added',
        data: await media.addToGallery(
          requireOrganization(req),
          userId,
          p.eventId,
          body,
          getRequestContext(req),
        ),
      });
    }),
  );

  router.put(
    '/gallery/order',
    validate({ params, body: orderBody }, async ({ params: p, body }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Gallery reordered',
        data: await media.reorderGallery(
          requireOrganization(req),
          userId,
          p.eventId,
          body.ids,
          getRequestContext(req),
        ),
      });
    }),
  );

  router.delete(
    '/gallery/:imageId',
    validate({ params: imageParams }, async ({ params: p }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Image removed',
        data: await media.removeFromGallery(
          requireOrganization(req),
          userId,
          p.eventId,
          p.imageId,
          getRequestContext(req),
        ),
      });
    }),
  );

  router.patch(
    '/images/:imageId',
    validate({ params: imageParams, body: altBody }, async ({ params: p, body }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Image updated',
        data: await media.updateAlt(
          requireOrganization(req),
          userId,
          p.eventId,
          p.imageId,
          body.alt,
        ),
      });
    }),
  );

  return router;
}
