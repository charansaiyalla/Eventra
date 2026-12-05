import type { RateLimitInfo } from 'express-rate-limit';

import type { AuthContext } from '../middleware/authenticate.middleware.js';

declare global {
  namespace Express {
    interface Request {
      /** Correlation ID assigned by the request-id middleware (always set). */
      requestId: string;
      /** Set by express-rate-limit on routes behind the limiter. */
      rateLimit?: RateLimitInfo;
      /** Set by the authenticate middleware on protected routes. */
      auth?: AuthContext;
    }

    interface Locals {
      /** Error code of a failed request, added to its request log line. */
      errorCode?: string;
    }
  }
}
