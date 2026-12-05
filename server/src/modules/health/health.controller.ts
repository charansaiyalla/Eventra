import type { Request, Response } from 'express';

import { sendSuccess } from '../../utils/api-response.js';

import type { HealthService } from './health.service.js';

export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  getHealth = (req: Request, res: Response): void => {
    // Probes must never be served from a cache.
    res.setHeader('Cache-Control', 'no-store');
    sendSuccess(req, res, {
      message: 'Eventra API is healthy',
      data: this.healthService.getHealth(),
    });
  };

  getReadiness = async (req: Request, res: Response): Promise<void> => {
    const readiness = await this.healthService.getReadiness();
    const ready = readiness.status === 'ready';

    res.setHeader('Cache-Control', 'no-store');
    // 503 tells orchestrators to stop routing traffic here. The body still uses
    // the success envelope: the readiness report itself was produced correctly.
    sendSuccess(req, res, {
      statusCode: ready ? 200 : 503,
      message: ready ? 'Eventra API is ready to accept traffic' : 'Eventra API is not ready',
      data: readiness,
    });
  };
}
