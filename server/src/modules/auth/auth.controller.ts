import type { AuthSessionResponse } from '@eventra/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';

import type { AppConfig } from '../../config/app.config.js';
import { requireAuth } from '../../middleware/authenticate.middleware.js';
import { sendSuccess } from '../../utils/api-response.js';
import { AppError } from '../../utils/app-error.js';
import { getRequestContext } from '../../utils/request-context.js';

import type {
  emailOnlySchema,
  googleLoginSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  sessionIdParamsSchema,
  tokenSchema,
} from './auth.schemas.js';
import type { AuthResult, AuthService } from './auth.service.js';
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from './refresh-cookie.js';
import type { SessionService } from './session.service.js';

type Body<S extends z.ZodType> = { body: z.output<S> };

/** Refresh token -> cookie only; the JSON body carries the access token and user. */
function respondWithSession(
  res: Response,
  req: Request,
  config: AppConfig,
  result: AuthResult,
  message: string,
) {
  setRefreshCookie(res, config.auth, result.refreshToken);
  res.setHeader('Cache-Control', 'no-store');
  const data: AuthSessionResponse = {
    accessToken: result.accessToken,
    expiresIn: result.expiresIn,
    user: result.user,
  };
  sendSuccess(req, res, { message, data });
}

const ACCEPTED_MESSAGES = {
  register: 'If this email can be used, we sent a link to verify it. Check your inbox.',
  resend: 'If this email needs verification, a new link is on its way.',
  forgot: 'If an account exists for this email, we sent a link to reset the password.',
};

export class AuthController {
  constructor(
    private readonly config: AppConfig,
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  register = async ({ body }: Body<typeof registerSchema>, req: Request, res: Response) => {
    await this.auth.register(body, getRequestContext(req));
    sendSuccess(req, res, { statusCode: 202, message: ACCEPTED_MESSAGES.register, data: null });
  };

  verifyEmail = async ({ body }: Body<typeof tokenSchema>, req: Request, res: Response) => {
    const result = await this.auth.verifyEmail(body.token, getRequestContext(req));
    sendSuccess(req, res, {
      message: result.alreadyVerified ? 'Your email is already verified' : 'Your email is verified',
      data: { verified: true, alreadyVerified: result.alreadyVerified },
    });
  };

  resendVerification = async (
    { body }: Body<typeof emailOnlySchema>,
    req: Request,
    res: Response,
  ) => {
    await this.auth.resendVerification(body.email);
    sendSuccess(req, res, { statusCode: 202, message: ACCEPTED_MESSAGES.resend, data: null });
  };

  login = async ({ body }: Body<typeof loginSchema>, req: Request, res: Response) => {
    const result = await this.auth.login(body, getRequestContext(req));
    respondWithSession(res, req, this.config, result, 'Signed in');
  };

  google = async ({ body }: Body<typeof googleLoginSchema>, req: Request, res: Response) => {
    const result = await this.auth.loginWithGoogle(body.credential, getRequestContext(req));
    respondWithSession(res, req, this.config, result, 'Signed in with Google');
  };

  refresh = async (req: Request, res: Response) => {
    try {
      const result = await this.auth.refresh(
        readRefreshCookie(req, this.config.auth),
        getRequestContext(req),
      );
      respondWithSession(res, req, this.config, result, 'Session refreshed');
    } catch (err) {
      // A dead session must not leave a dead cookie behind (except during a
      // benign rotation race, where the browser already holds the new one).
      if (!(err instanceof AppError && err.code === 'REFRESH_TOKEN_ROTATED')) {
        clearRefreshCookie(res, this.config.auth);
      }
      throw err;
    }
  };

  logout = async (req: Request, res: Response) => {
    await this.auth.logout(
      { refreshToken: readRefreshCookie(req, this.config.auth), auth: req.auth },
      getRequestContext(req),
    );
    clearRefreshCookie(res, this.config.auth);
    sendSuccess(req, res, { message: 'Signed out', data: null });
  };

  logoutAll = async (req: Request, res: Response) => {
    const auth = requireAuth(req);
    const revoked = await this.auth.logoutAll(auth.userId, getRequestContext(req));
    clearRefreshCookie(res, this.config.auth);
    sendSuccess(req, res, { message: 'Signed out of all devices', data: { revoked } });
  };

  forgotPassword = async ({ body }: Body<typeof emailOnlySchema>, req: Request, res: Response) => {
    await this.auth.forgotPassword(body.email, getRequestContext(req));
    sendSuccess(req, res, { statusCode: 202, message: ACCEPTED_MESSAGES.forgot, data: null });
  };

  resetPassword = async (
    { body }: Body<typeof resetPasswordSchema>,
    req: Request,
    res: Response,
  ) => {
    await this.auth.resetPassword(body.token, body.password, getRequestContext(req));
    clearRefreshCookie(res, this.config.auth);
    sendSuccess(req, res, {
      message: 'Your password was reset. Sign in with your new password.',
      data: null,
    });
  };

  me = async (req: Request, res: Response) => {
    const auth = requireAuth(req);
    sendSuccess(req, res, {
      message: 'Current user',
      data: await this.auth.serializeUser(auth.userId),
    });
  };

  listSessions = async (req: Request, res: Response) => {
    const auth = requireAuth(req);
    sendSuccess(req, res, {
      message: 'Active sessions',
      data: await this.sessions.listActive(auth.userId, auth.sessionId),
    });
  };

  revokeSession = async (
    { params }: { params: z.output<typeof sessionIdParamsSchema> },
    req: Request,
    res: Response,
  ) => {
    const auth = requireAuth(req);
    // Scoped to the caller: another user's session ID simply isn't found.
    const revoked = await this.sessions.revoke(
      { sessionId: params.sessionId, userId: auth.userId },
      'user_revoked',
    );
    if (!revoked) {
      throw new AppError({
        statusCode: 404,
        code: 'SESSION_NOT_FOUND',
        message: 'Session not found',
      });
    }
    if (params.sessionId === auth.sessionId) clearRefreshCookie(res, this.config.auth);
    sendSuccess(req, res, { message: 'Session signed out', data: null });
  };

  revokeOtherSessions = async (req: Request, res: Response) => {
    const auth = requireAuth(req);
    const revoked = await this.sessions.revokeAll(auth.userId, 'user_revoked', {
      exceptSessionId: auth.sessionId,
    });
    sendSuccess(req, res, { message: 'Signed out of other devices', data: { revoked } });
  };

  authConfig = (req: Request, res: Response) => {
    sendSuccess(req, res, {
      message: 'Auth configuration',
      data: {
        googleEnabled: this.auth.googleEnabled,
        avatarUploadsEnabled: Boolean(this.config.media.cloudinary),
      },
    });
  };
}
