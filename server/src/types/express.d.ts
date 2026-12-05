import type { RateLimitInfo } from 'express-rate-limit';

import type { AuthContext } from '../middleware/authenticate.middleware.js';
import type { OrganizationContext } from '../middleware/authorize.middleware.js';

declare global {
  namespace Express {
    interface Request {
      /** Correlation ID assigned by the request-id middleware (always set). */
      requestId: string;
      /** Set by express-rate-limit on routes behind the limiter. */
      rateLimit?: RateLimitInfo;
      /** Set by the authenticate middleware on protected routes. */
      auth?: AuthContext;
      /** Exact request bytes, kept only for webhook signature verification. */
      rawBody?: Buffer;
      /** Set by `authorize()` on organization routes. */
      organization?: OrganizationContext;
    }

    interface Locals {
      /** Error code of a failed request, added to its request log line. */
      errorCode?: string;
    }
  }
}
