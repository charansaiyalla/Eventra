import type { RequestHandler } from 'express';

import { AppError } from '../utils/app-error.js';

/** Final route handler: nothing matched the path. */
export const notFoundMiddleware: RequestHandler = (req) => {
  throw new AppError({
    statusCode: 404,
    code: 'ROUTE_NOT_FOUND',
    message: `Route ${req.method} ${req.path} not found`,
  });
};

/**
 * Attach with `router.route(path).get(...).all(methodNotAllowed(['GET']))` to
 * answer 405 (with an `Allow` header) when the path exists but the method does not.
 */
export function methodNotAllowed(allowed: readonly string[]): RequestHandler {
  const allowHeader = [...new Set([...allowed, ...(allowed.includes('GET') ? ['HEAD'] : [])])].join(
    ', ',
  );
  return (req, res) => {
    res.setHeader('Allow', allowHeader);
    throw new AppError({
      statusCode: 405,
      code: 'METHOD_NOT_ALLOWED',
      message: `Method ${req.method} is not allowed for ${req.baseUrl}${req.path === '/' ? '' : req.path}`,
    });
  };
}
