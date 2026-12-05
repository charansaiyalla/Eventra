import express, { type Express } from 'express';

import { appConfig, type AppConfig } from './config/app.config.js';
import { AppLifecycle } from './infrastructure/lifecycle/app-lifecycle.js';
import { requestLogger } from './infrastructure/logging/request-logger.js';
import { createCorsMiddleware } from './middleware/cors.middleware.js';
import { createErrorMiddleware } from './middleware/error.middleware.js';
import { notFoundMiddleware } from './middleware/not-found.middleware.js';
import { requestIdMiddleware } from './middleware/request-id.middleware.js';
import { securityMiddleware } from './middleware/security.middleware.js';
import { createApiRouter } from './routes/index.js';

export interface CreateAppOptions {
  config?: AppConfig;
  lifecycle?: AppLifecycle;
}

/**
 * Composes the Express application. Pure construction: no ports, no
 * connections, no signal handlers, so tests can use it directly with Supertest.
 */
export function createApp({
  config = appConfig,
  lifecycle = new AppLifecycle(),
}: CreateAppOptions = {}): Express {
  const app = express();

  app.disable('x-powered-by');
  // Only trust X-Forwarded-* from the configured number of proxy hops; trusting
  // blindly would let clients spoof their IP and dodge rate limits.
  app.set('trust proxy', config.trustProxy);

  // Order matters; see server/README.md -> "Middleware order".
  app.use(requestIdMiddleware);
  app.use(requestLogger);
  app.use(securityMiddleware);
  app.use(createCorsMiddleware(config));
  app.use(express.json({ limit: config.bodyLimit }));

  app.use(config.apiPrefix, createApiRouter({ config, lifecycle }));

  app.use(notFoundMiddleware);
  app.use(createErrorMiddleware(config));

  return app;
}
