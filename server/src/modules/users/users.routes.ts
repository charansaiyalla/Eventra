import { Router, type RequestHandler } from 'express';

import type { AppConfig } from '../../config/app.config.js';
import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { optionalLimiter } from '../../middleware/rate-limit.middleware.js';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { getRequestContext } from '../../utils/request-context.js';
import type { AuthService } from '../auth/auth.service.js';
import { clearRefreshCookie } from '../auth/refresh-cookie.js';

import type { AccountService } from './account.service.js';
import {
  changeEmailSchema,
  changePasswordSchema,
  confirmEmailChangeSchema,
  deletionRequestSchema,
  setAvatarSchema,
  updateProfileSchema,
} from './users.schemas.js';

interface UsersRouterDeps {
  config: AppConfig;
  auth: AuthService;
  accounts: AccountService;
  authenticate: RequestHandler;
}

/** `/users/me/*`: the signed-in user's own profile and account. No other user is addressable. */
export function createUsersRouter({
  config,
  auth,
  accounts,
  authenticate,
}: UsersRouterDeps): Router {
  const router = Router();
  // Re-authentication endpoints check a password: limit guessing.
  const sensitiveLimiter = optionalLimiter(config.auth.rateLimitsEnabled, {
    prefix: 'account-sensitive',
    windowMs: 15 * 60_000,
    max: 10,
    message: 'Too many attempts. Please wait a few minutes and try again.',
  });

  // Confirming an email change works from the emailed link, even when signed out.
  router.post(
    '/me/email/confirm',
    validate({ body: confirmEmailChangeSchema }, async ({ body }, req, res) => {
      const result = await accounts.confirmEmailChange(body.token, getRequestContext(req));
      sendSuccess(req, res, { message: 'Your email address was updated', data: result });
    }),
  );

  router.use(authenticate);

  router.get('/me', async (req, res) => {
    const { userId } = requireAuth(req);
    sendSuccess(req, res, { message: 'Your profile', data: await auth.serializeUser(userId) });
  });

  router.patch(
    '/me',
    validate({ body: updateProfileSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      const user = await accounts.updateProfile(userId, body, getRequestContext(req));
      sendSuccess(req, res, { message: 'Profile updated', data: user });
    }),
  );

  router.post('/me/avatar/upload-signature', (req, res) => {
    const { userId } = requireAuth(req);
    sendSuccess(req, res, {
      message: 'Upload signature',
      data: accounts.createAvatarUpload(userId),
    });
  });

  router.put(
    '/me/avatar',
    validate({ body: setAvatarSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      sendSuccess(req, res, {
        message: 'Profile photo updated',
        data: await accounts.setAvatar(userId, body, getRequestContext(req)),
      });
    }),
  );

  router.delete('/me/avatar', async (req, res) => {
    const { userId } = requireAuth(req);
    sendSuccess(req, res, {
      message: 'Profile photo removed',
      data: await accounts.removeAvatar(userId, getRequestContext(req)),
    });
  });

  router.post(
    '/me/email',
    sensitiveLimiter,
    validate({ body: changeEmailSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      await accounts.requestEmailChange(userId, body, getRequestContext(req));
      sendSuccess(req, res, {
        statusCode: 202,
        message: 'If that address can be used, we sent a confirmation link to it.',
        data: null,
      });
    }),
  );

  router.post(
    '/me/password',
    sensitiveLimiter,
    validate({ body: changePasswordSchema }, async ({ body }, req, res) => {
      const auth = requireAuth(req);
      const result = await accounts.changePassword(auth, body, getRequestContext(req));
      sendSuccess(req, res, { message: 'Password changed', data: result });
    }),
  );

  router.post(
    '/me/deletion',
    sensitiveLimiter,
    validate({ body: deletionRequestSchema }, async ({ body }, req, res) => {
      const { userId } = requireAuth(req);
      const result = await accounts.requestDeletion(userId, body, getRequestContext(req));
      clearRefreshCookie(res, config.auth);
      sendSuccess(req, res, { message: 'Your account is scheduled for deletion', data: result });
    }),
  );

  return router;
}
