import type { RateLimitInfo } from 'express-rate-limit';

declare global {
  namespace Express {
    interface Request {
      /** Correlation ID assigned by the request-id middleware (always set). */
      requestId: string;
      /** Set by express-rate-limit on routes behind the limiter. */
      rateLimit?: RateLimitInfo;
    }

    interface Locals {
      /** Error code of a failed request, added to its request log line. */
      errorCode?: string;
    }
  }
}
