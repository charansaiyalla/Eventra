import cookieParser from 'cookie-parser';
import express, { type Express, type Request } from 'express';

import { appConfig, type AppConfig } from './config/app.config.js';
import { AppLifecycle } from './infrastructure/lifecycle/app-lifecycle.js';
import { requestLogger } from './infrastructure/logging/request-logger.js';
import { createCorsMiddleware } from './middleware/cors.middleware.js';
import { createErrorMiddleware } from './middleware/error.middleware.js';
import { notFoundMiddleware } from './middleware/not-found.middleware.js';
import { requestIdMiddleware } from './middleware/request-id.middleware.js';
import { securityMiddleware } from './middleware/security.middleware.js';
import { RAZORPAY_WEBHOOK_PATH } from './modules/payments/payments.routes.js';
import { createApiRouter } from './routes/index.js';
import { createServices, type Services } from './services.js';

export interface CreateAppOptions {
  config?: AppConfig;
  lifecycle?: AppLifecycle;
  /** Defaults to services built from `config`. */
  services?: Services;
}

/**
 * Composes the Express application. Pure construction: no ports, no
 * connections, no signal handlers, so tests can use it directly with Supertest.
 */
export function createApp({
  config = appConfig,
  lifecycle = new AppLifecycle(),
  services = createServices(config),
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
  app.use(
    express.json({
      limit: config.bodyLimit,
      // Webhook signatures are computed over the exact bytes received, so keep
      // them for that one route (and nowhere else, to avoid holding copies).
      verify: (req, _res, buf) => {
        if (req.url?.split('?')[0]?.endsWith(RAZORPAY_WEBHOOK_PATH)) {
          (req as Request).rawBody = Buffer.from(buf);
        }
      },
    }),
  );
  // Only the refresh-token cookie is read; no signed cookies are used.
  app.use(cookieParser());

  app.use(config.apiPrefix, createApiRouter({ config, lifecycle, services }));

  app.use(notFoundMiddleware);
  app.use(createErrorMiddleware(config));

  return app;
}
