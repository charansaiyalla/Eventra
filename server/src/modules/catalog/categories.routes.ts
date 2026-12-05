import { Router, type RequestHandler } from 'express';

import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { requirePlatformAdmin } from '../../middleware/authorize.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';

import {
  categoryIdParamsSchema,
  categoryImageSchema,
  categorySlugParamsSchema,
  categoryStatusSchema,
  createCategorySchema,
  reorderCategoriesSchema,
  updateCategorySchema,
} from './categories.schemas.js';
import type { CategoriesService } from './categories.service.js';

interface Deps {
  categories: CategoriesService;
  authenticate: RequestHandler;
}

/** `/categories`: public, active categories only. */
export function createCategoriesRouter({ categories }: Pick<Deps, 'categories'>): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    sendSuccess(req, res, { message: 'Categories', data: await categories.listPublic() });
  });

  router.get(
    '/:slug',
    validate({ params: categorySlugParamsSchema }, async ({ params }, req, res) => {
      const all = await categories.listPublic();
      const match = all
        .flatMap((root) => [root, ...root.children])
        .find((c) => c.slug === params.slug);
      if (!match) throw AppError.notFound('Category not found', 'CATEGORY_NOT_FOUND');
      sendSuccess(req, res, { message: 'Category', data: match });
    }),
  );

  return router;
}

/** `/admin/categories`: platform administrators only. */
export function createAdminCategoriesRouter({ categories, authenticate }: Deps): Router {
  const router = Router();
  router.use(authenticate, requirePlatformAdmin);

  router.get('/', async (req, res) => {
    sendSuccess(req, res, { message: 'Categories', data: await categories.listAll() });
  });

  router.post(
    '/',
    validate({ body: createCategorySchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      const created = await categories.create(userId, body, getRequestContext(req));
      sendSuccess(req, res, { statusCode: 201, message: 'Category created', data: created });
    }),
  );

  router.put(
    '/order',
    validate({ body: reorderCategoriesSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Categories reordered',
        data: await categories.reorder(userId, body.ids, getRequestContext(req)),
      });
    }),
  );

  router.post('/images/upload-signature', (req, res) => {
    sendSuccess(req, res, { message: 'Upload signature', data: categories.imageUploadSignature() });
  });

  router.get(
    '/:categoryId',
    validate({ params: categoryIdParamsSchema }, async ({ params }, req, res) => {
      sendSuccess(req, res, { message: 'Category', data: await categories.get(params.categoryId) });
    }),
  );

  router.patch(
    '/:categoryId',
    validate(
      { params: categoryIdParamsSchema, body: updateCategorySchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: 'Category updated',
          data: await categories.update(userId, params.categoryId, body, getRequestContext(req)),
        });
      },
    ),
  );

  router.post(
    '/:categoryId/status',
    validate(
      { params: categoryIdParamsSchema, body: categoryStatusSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: body.isActive ? 'Category activated' : 'Category deactivated',
          data: await categories.setActive(
            userId,
            params.categoryId,
            body.isActive,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  router.put(
    '/:categoryId/image',
    validate(
      { params: categoryIdParamsSchema, body: categoryImageSchema },
      async ({ params, body }, req, res) => {
        const { userId } = requireAuth(req);
        sendSuccess(req, res, {
          message: 'Category image updated',
          data: await categories.setImage(
            userId,
            params.categoryId,
            body.image,
            getRequestContext(req),
          ),
        });
      },
    ),
  );

  router.delete(
    '/:categoryId',
    validate({ params: categoryIdParamsSchema }, async ({ params }, req, res) => {
      const { userId } = requireAuth(req);
      await categories.remove(userId, params.categoryId, getRequestContext(req));
      sendSuccess(req, res, { message: 'Category deleted', data: null });
    }),
  );

  return router;
}
