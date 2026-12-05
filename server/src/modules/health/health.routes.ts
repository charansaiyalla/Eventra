import { Router } from 'express';

import type { AppConfig } from '../../config/app.config.js';
import type { AppLifecycle } from '../../infrastructure/lifecycle/app-lifecycle.js';
import { methodNotAllowed } from '../../middleware/not-found.middleware.js';

import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

interface HealthRouterDeps {
  config: AppConfig;
  lifecycle: AppLifecycle;
}

/** Mounted at the API root: `GET /health` (liveness) and `GET /ready` (readiness). */
export function createHealthRouter({ config, lifecycle }: HealthRouterDeps): Router {
  const controller = new HealthController(new HealthService(config, lifecycle));
  const router = Router();

  router
    .route('/health')
    .get(controller.getHealth)
    .all(methodNotAllowed(['GET']));
  router
    .route('/ready')
    .get(controller.getReadiness)
    .all(methodNotAllowed(['GET']));

  return router;
}
