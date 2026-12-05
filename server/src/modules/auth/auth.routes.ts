import { Router, type RequestHandler } from 'express';

import type { AppConfig } from '../../config/app.config.js';
import { createCsrfProtection } from '../../middleware/csrf.middleware.js';
import { ipAndEmailKey, optionalLimiter } from '../../middleware/rate-limit.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';

import { AuthController } from './auth.controller.js';
import {
  emailOnlySchema,
  googleLoginSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  sessionIdParamsSchema,
  tokenSchema,
} from './auth.schemas.js';
import type { AuthService } from './auth.service.js';
import type { SessionService } from './session.service.js';

interface AuthRouterDeps {
  config: AppConfig;
  auth: AuthService;
  sessions: SessionService;
  authenticate: RequestHandler;
}

const MINUTE = 60_000;

export function createAuthRouter({ config, auth, sessions, authenticate }: AuthRouterDeps): Router {
  const controller = new AuthController(config, auth, sessions);
  const router = Router();
  const csrf = createCsrfProtection([config.clientUrl]);
  const on = config.auth.rateLimitsEnabled;

  // Brute-force protection: per IP+account, on top of the account lockout.
  const credentialLimiter = optionalLimiter(on, {
    prefix: 'auth-credentials',
    windowMs: 15 * MINUTE,
    max: 10,
    keyGenerator: ipAndEmailKey,
    message: 'Too many sign-in attempts. Please wait a few minutes and try again.',
  });
  const emailLimiter = optionalLimiter(on, {
    prefix: 'auth-email',
    windowMs: 60 * MINUTE,
    max: 5,
    keyGenerator: ipAndEmailKey,
    message: 'Too many requests for this email. Please try again later.',
  });
  const registerLimiter = optionalLimiter(on, {
    prefix: 'auth-register',
    windowMs: 60 * MINUTE,
    max: 10,
  });
  const tokenLimiter = optionalLimiter(on, {
    prefix: 'auth-token',
    windowMs: 15 * MINUTE,
    max: 30,
  });
  const refreshLimiter = optionalLimiter(on, {
    prefix: 'auth-refresh',
    windowMs: 15 * MINUTE,
    max: 120,
  });

  router.get('/config', controller.authConfig);

  router.post(
    '/register',
    registerLimiter,
    validate({ body: registerSchema }, controller.register),
  );
  router.post(
    '/verify-email',
    tokenLimiter,
    validate({ body: tokenSchema }, controller.verifyEmail),
  );
  router.post(
    '/resend-verification',
    emailLimiter,
    validate({ body: emailOnlySchema }, controller.resendVerification),
  );
  router.post('/login', credentialLimiter, validate({ body: loginSchema }, controller.login));
  router.post(
    '/google',
    credentialLimiter,
    validate({ body: googleLoginSchema }, controller.google),
  );
  router.post(
    '/forgot-password',
    emailLimiter,
    validate({ body: emailOnlySchema }, controller.forgotPassword),
  );
  router.post(
    '/reset-password',
    tokenLimiter,
    validate({ body: resetPasswordSchema }, controller.resetPassword),
  );

  // Cookie-authenticated: CSRF-protected.
  router.post('/refresh', refreshLimiter, csrf, controller.refresh);
  router.post('/logout', csrf, controller.logout);

  // Bearer-authenticated.
  router.get('/me', authenticate, controller.me);
  router.post('/logout-all', authenticate, controller.logoutAll);
  router.get('/sessions', authenticate, controller.listSessions);
  router.delete('/sessions', authenticate, controller.revokeOtherSessions);
  router.delete(
    '/sessions/:sessionId',
    authenticate,
    validate({ params: sessionIdParamsSchema }, controller.revokeSession),
  );

  return router;
}
