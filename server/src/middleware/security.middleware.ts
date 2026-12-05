import helmet from 'helmet';

/**
 * Helmet defaults, tightened for a JSON API: the API never serves HTML,
 * scripts or frames, so the content security policy denies everything.
 * Identical in every environment.
 */
export const securityMiddleware = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'none'"],
    },
  },
  frameguard: { action: 'deny' },
  referrerPolicy: { policy: 'no-referrer' },
});
