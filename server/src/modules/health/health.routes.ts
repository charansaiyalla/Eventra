import type { ApiSuccessResponse, HealthStatus } from '@eventra/shared';
import { Router } from 'express';

import { env } from '../../config/env.js';

export const healthRouter = Router();

/**
 * Application liveness only: confirms the HTTP process is up and serving.
 * Database/cache readiness is deliberately NOT reported here; it will be a
 * separate check once those connections are implemented.
 */
healthRouter.get('/', (_req, res) => {
  const body: ApiSuccessResponse<HealthStatus> = {
    success: true,
    data: {
      status: 'ok',
      scope: 'application',
      service: 'eventra-api',
      environment: env.NODE_ENV,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
  };

  res.status(200).json(body);
});
