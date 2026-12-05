import { Router } from 'express';

import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';

import { echoBodySchema, echoParamsSchema, echoQuerySchema } from './examples.schemas.js';

/**
 * Development-only routes that exercise the request pipeline end to end.
 * Mounted only when `config.enableExampleRoutes` is true (never in production).
 */
export function createExamplesRouter(): Router {
  const router = Router();

  // Validation: params + query + body, all typed in the handler.
  router.post(
    '/echo/:slug',
    validate(
      { params: echoParamsSchema, query: echoQuerySchema, body: echoBodySchema },
      ({ params, query, body }, req, res) => {
        sendSuccess(req, res, {
          statusCode: 201,
          message: 'Input validated successfully',
          data: { slug: params.slug, verbose: query.verbose, ...body },
        });
      },
    ),
  );

  // Unexpected failure inside an async handler: proves Express 5 forwards the
  // rejection to the error middleware and internals stay hidden in production.
  router.get('/failure', async () => {
    await Promise.resolve();
    throw new Error('Simulated failure: internal detail that must never reach clients');
  });

  return router;
}
