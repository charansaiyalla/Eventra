import { Router } from 'express';

import type { AppConfig } from '../config/app.config.js';
import type { AppLifecycle } from '../infrastructure/lifecycle/app-lifecycle.js';
import { createRateLimiter } from '../middleware/rate-limit.middleware.js';
import { createShutdownMiddleware } from '../middleware/shutdown.middleware.js';
import { createExamplesRouter } from '../modules/examples/examples.routes.js';
import { createHealthRouter } from '../modules/health/health.routes.js';

interface ApiRouterDeps {
  config: AppConfig;
  lifecycle: AppLifecycle;
}

/**
 * Central registry for everything under `/api/v1`. New modules register their
 * router here, below the rate limiter.
 */
export function createApiRouter({ config, lifecycle }: ApiRouterDeps): Router {
  const router = Router();

  // Probes come first: never rate limited, and still answer during shutdown
  // (/ready then reports not_ready so traffic drains away).
  router.use(createHealthRouter({ config, lifecycle }));

  router.use(createShutdownMiddleware(lifecycle));
  router.use(createRateLimiter(config.rateLimit));

  if (config.enableExampleRoutes) {
    router.use('/examples', createExamplesRouter());
  }

  // Future modules: router.use('/auth', ...), router.use('/events', ...), ...

  return router;
}
