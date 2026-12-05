import { randomUUID } from 'node:crypto';

import { errors, jwtVerify, SignJWT } from 'jose';

import type { AuthConfig } from '../../../config/app.config.js';
import { AppError } from '../../../utils/app-error.js';

export interface AccessTokenClaims {
  userId: string;
  sessionId: string;
}

const ALGORITHM = 'HS256';

/**
 * Short-lived JWT access tokens (HS256). They identify the user and the
 * session; authorization data (roles, permissions) is never embedded, so it is
 * always read from the database and can't go stale.
 */
export class AccessTokenService {
  private readonly key: Uint8Array;

  constructor(private readonly config: AuthConfig) {
    this.key = new TextEncoder().encode(config.accessTokenSecret);
  }

  get ttlSeconds(): number {
    return this.config.accessTokenTtlSeconds;
  }

  async sign({ userId, sessionId }: AccessTokenClaims): Promise<string> {
    return new SignJWT({ sid: sessionId, typ: 'access' })
      .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
      .setSubject(userId)
      .setJti(randomUUID())
      .setIssuer(this.config.issuer)
      .setAudience(this.config.audience)
      .setIssuedAt()
      .setExpirationTime(`${this.config.accessTokenTtlSeconds}s`)
      .sign(this.key);
  }

  /** Throws 401 ACCESS_TOKEN_EXPIRED or INVALID_ACCESS_TOKEN. */
  async verify(token: string): Promise<AccessTokenClaims> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        algorithms: [ALGORITHM],
        issuer: this.config.issuer,
        audience: this.config.audience,
        requiredClaims: ['sub', 'exp', 'iat'],
      });
      if (payload.typ !== 'access' || typeof payload.sid !== 'string' || !payload.sub) {
        throw new Error('unexpected claims');
      }
      return { userId: payload.sub, sessionId: payload.sid };
    } catch (err) {
      if (err instanceof errors.JWTExpired) {
        throw new AppError({
          statusCode: 401,
          code: 'ACCESS_TOKEN_EXPIRED',
          message: 'Your session token has expired',
        });
      }
      throw new AppError({
        statusCode: 401,
        code: 'INVALID_ACCESS_TOKEN',
        message: 'Invalid authentication token',
        cause: err,
      });
    }
  }
}
