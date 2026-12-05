import type { Request, RequestHandler } from 'express';

import type { SessionService } from '../modules/auth/session.service.js';
import { UserModel } from '../modules/users/user.model.js';
import { AppError } from '../utils/app-error.js';

export interface AuthContext {
  userId: string;
  sessionId: string;
  email: string;
  platformRole: 'user' | 'super_admin';
}

const unauthenticated = () =>
  new AppError({ statusCode: 401, code: 'UNAUTHENTICATED', message: 'Sign in to continue' });

/**
 * Authentication only: proves who the caller is. It verifies the access token,
 * then re-checks the session and account against the database on every
 * request, so revoking a session or suspending a user takes effect
 * immediately. Authorization (roles, permissions, organizations) is separate.
 */
export function createAuthenticate(sessions: SessionService): RequestHandler {
  return async (req, _res, next) => {
    const header = req.get('authorization');
    const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null;
    if (!match?.[1]) throw unauthenticated();

    const claims = await sessions.accessTokens.verify(match[1]);
    await sessions.assertActive(claims.sessionId, claims.userId);

    const user = await UserModel.findById(claims.userId).select('email status platformRole').lean();
    if (!user) throw unauthenticated();
    if (user.status !== 'active') {
      throw new AppError({
        statusCode: 403,
        code: 'ACCOUNT_DISABLED',
        message: 'This account is not active',
      });
    }

    req.auth = {
      userId: claims.userId,
      sessionId: claims.sessionId,
      email: user.email,
      platformRole: user.platformRole,
    };
    next();
  };
}

/** For controllers behind `authenticate`: returns the auth context or fails closed. */
export function requireAuth(req: Request): AuthContext {
  if (!req.auth) throw unauthenticated();
  return req.auth;
}
