import { REQUEST_ID_HEADER } from '@eventra/shared';
import type { CorsOptions } from 'cors';

import { AppError } from '../utils/app-error.js';

import type { AppConfig } from './app.config.js';

export function buildCorsOptions(config: Pick<AppConfig, 'clientUrl'>): CorsOptions {
  const allowedOrigins = new Set([config.clientUrl]);

  return {
    origin(origin, callback) {
      // No Origin header: same-origin, server-to-server, curl, health probes.
      // CORS only governs browsers, so there is nothing to enforce here.
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, origin ?? false);
        return;
      }
      callback(
        new AppError({
          statusCode: 403,
          code: 'CORS_ORIGIN_DENIED',
          message: 'This origin is not allowed to access the Eventra API',
        }),
      );
    },
    // Needed for the HTTP-only refresh cookie planned for the auth module.
    // Safe because the origin is an explicit allow-list, never "*".
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', REQUEST_ID_HEADER],
    exposedHeaders: [REQUEST_ID_HEADER, 'RateLimit', 'RateLimit-Policy', 'Retry-After'],
    maxAge: 600,
    optionsSuccessStatus: 204,
  };
}
