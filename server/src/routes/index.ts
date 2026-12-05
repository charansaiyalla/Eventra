import { Router } from 'express';

import type { AppConfig } from '../config/app.config.js';
import type { AppLifecycle } from '../infrastructure/lifecycle/app-lifecycle.js';
import { createRateLimiter } from '../middleware/rate-limit.middleware.js';
import { createShutdownMiddleware } from '../middleware/shutdown.middleware.js';
import { createAuthRouter } from '../modules/auth/auth.routes.js';
import { createExamplesRouter } from '../modules/examples/examples.routes.js';
import { createHealthRouter } from '../modules/health/health.routes.js';
import {
  createAdminOrganizationsRouter,
  createOrganizationsRouter,
} from '../modules/organizations/organizations.routes.js';
import { createUsersRouter } from '../modules/users/users.routes.js';
import type { Services } from '../services.js';

interface ApiRouterDeps {
  config: AppConfig;
  lifecycle: AppLifecycle;
  services: Services;
}

/**
 * Central registry for everything under `/api/v1`. New modules register their
 * router here, below the rate limiter.
 */
export function createApiRouter({ config, lifecycle, services }: ApiRouterDeps): Router {
  const router = Router();

  // Probes come first: never rate limited, and still answer during shutdown
  // (/ready then reports not_ready so traffic drains away).
  router.use(createHealthRouter({ config, lifecycle }));

  router.use(createShutdownMiddleware(lifecycle));
  router.use(createRateLimiter(config.rateLimit));

  if (config.enableExampleRoutes) {
    router.use('/examples', createExamplesRouter());
  }

  router.use(
    '/auth',
    createAuthRouter({
      config,
      auth: services.auth,
      sessions: services.sessions,
      authenticate: services.authenticate,
    }),
  );
  router.use(
    '/users',
    createUsersRouter({
      config,
      auth: services.auth,
      accounts: services.accounts,
      authenticate: services.authenticate,
    }),
  );
  router.use(
    '/organizations',
    createOrganizationsRouter({
      organizations: services.organizations,
      authenticate: services.authenticate,
    }),
  );
  router.use(
    '/admin/organizations',
    createAdminOrganizationsRouter({
      organizations: services.organizations,
      authenticate: services.authenticate,
    }),
  );

  return router;
}
