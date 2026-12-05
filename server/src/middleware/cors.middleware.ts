import cors from 'cors';
import type { RequestHandler } from 'express';

import type { AppConfig } from '../config/app.config.js';
import { buildCorsOptions } from '../config/cors.config.js';

/** Answers preflight requests and rejects disallowed browser origins with a 403. */
export function createCorsMiddleware(config: Pick<AppConfig, 'clientUrl'>): RequestHandler {
  return cors(buildCorsOptions(config));
}
