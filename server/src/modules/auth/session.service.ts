import type { SessionSummary } from '@eventra/shared';
import type { ClientSession, Types } from 'mongoose';
import type { Logger } from 'pino';

import type { AuthConfig } from '../../config/app.config.js';
import { AppError } from '../../utils/app-error.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';

import { AccessTokenService } from './security/access-token.js';
import { generateOpaqueToken, hashToken } from './security/tokens.js';
import { SessionModel, type SessionRevokeReason } from './session.model.js';

export interface IssuedSession {
  sessionId: string;
  accessToken: string;
  expiresIn: number;
  /** Plaintext refresh token: goes into the HTTP-only cookie and nowhere else. */
  refreshToken: string;
}

const unauthenticated = (code: string, message: string) =>
  new AppError({ statusCode: 401, code, message });

/** Number of rotated-out refresh token hashes kept per session for reuse detection. */
const PREVIOUS_HASHES_KEPT = 10;

/**
 * Login sessions and refresh-token rotation.
 *
 * Each session is one refresh-token family. Every refresh replaces the
 * session's token (rotation); the old hash is kept so that presenting it again
 * is recognised as reuse. Reuse within a short grace window right after a
 * rotation is a benign race (two tabs refreshing at once) and is rejected
 * without side effects; later reuse means the token leaked, so the whole
 * session is revoked and a security event recorded.
 */
export class SessionService {
  readonly accessTokens: AccessTokenService;

  constructor(
    private readonly config: AuthConfig,
    private readonly audit: AuditService,
    private readonly logger: Logger,
  ) {
    this.accessTokens = new AccessTokenService(config);
  }

  private hash(refreshToken: string): string {
    return hashToken(this.config.tokenHashSecret, 'refresh', refreshToken);
  }

  async create(
    input: {
      userId: Types.ObjectId | string;
      authMethod: 'password' | 'google';
      context: RequestContext;
    },
    session?: ClientSession,
  ): Promise<IssuedSession> {
    const now = new Date();
    const refreshToken = generateOpaqueToken();
    const [doc] = await SessionModel.create(
      [
        {
          userId: input.userId,
          refreshTokenHash: this.hash(refreshToken),
          authMethod: input.authMethod,
          expiresAt: new Date(now.getTime() + this.config.refreshTokenTtlMs),
          lastRotatedAt: now,
          lastUsedAt: now,
          ipAddress: input.context.ipAddress,
          device: input.context.device,
        },
      ],
      { session },
    );
    const sessionId = doc!._id.toString();
    const accessToken = await this.accessTokens.sign({ userId: String(input.userId), sessionId });
    return { sessionId, accessToken, expiresIn: this.accessTokens.ttlSeconds, refreshToken };
  }

  /** Rotates the refresh token. Returns new tokens and the session's user ID. */
  async rotate(
    refreshToken: string | undefined,
    context: RequestContext,
  ): Promise<IssuedSession & { userId: string }> {
    if (!refreshToken) throw unauthenticated('REFRESH_TOKEN_MISSING', 'You are not signed in');

    const presentedHash = this.hash(refreshToken);
    const now = new Date();
    const current = await SessionModel.findOne({ refreshTokenHash: presentedHash }).lean();

    if (!current) {
      await this.handleUnknownRefreshToken(presentedHash, context);
      throw unauthenticated(
        'INVALID_REFRESH_TOKEN',
        'Your session is no longer valid. Please sign in again.',
      );
    }
    if (current.revokedAt) {
      throw unauthenticated(
        'SESSION_REVOKED',
        'This session was signed out. Please sign in again.',
      );
    }
    if (current.expiresAt <= now) {
      throw unauthenticated('SESSION_EXPIRED', 'Your session has expired. Please sign in again.');
    }

    const nextToken = generateOpaqueToken();
    // Conditional on the presented hash: of two concurrent rotations, only one wins.
    const result = await SessionModel.updateOne(
      { _id: current._id, refreshTokenHash: presentedHash, revokedAt: null },
      {
        $set: { refreshTokenHash: this.hash(nextToken), lastRotatedAt: now, lastUsedAt: now },
        $push: { previousTokenHashes: { $each: [presentedHash], $slice: -PREVIOUS_HASHES_KEPT } },
      },
    );
    if (result.modifiedCount !== 1) {
      throw unauthenticated(
        'REFRESH_TOKEN_ROTATED',
        'Your session was refreshed elsewhere. Retry.',
      );
    }

    const sessionId = current._id.toString();
    const userId = current.userId.toString();
    const accessToken = await this.accessTokens.sign({ userId, sessionId });
    return {
      sessionId,
      userId,
      accessToken,
      expiresIn: this.accessTokens.ttlSeconds,
      refreshToken: nextToken,
    };
  }

  private async handleUnknownRefreshToken(
    presentedHash: string,
    context: RequestContext,
  ): Promise<void> {
    const family = await SessionModel.findOne({ previousTokenHashes: presentedHash })
      .select('_id userId revokedAt lastRotatedAt')
      .lean();
    if (!family || family.revokedAt) return;

    const sinceRotation = Date.now() - family.lastRotatedAt.getTime();
    if (sinceRotation <= this.config.refreshReuseGraceMs) {
      // Concurrent refresh from another tab: the browser already holds the new cookie.
      throw unauthenticated(
        'REFRESH_TOKEN_ROTATED',
        'Your session was refreshed elsewhere. Retry.',
      );
    }

    await this.revoke({ sessionId: family._id, userId: family.userId }, 'refresh_token_reuse');
    this.logger.warn(
      { sessionId: family._id.toString(), userId: family.userId.toString() },
      'Refresh token reuse detected; session revoked',
    );
    await this.audit.record({
      action: 'auth.refresh_token_reuse_detected',
      actorUserId: family.userId.toString(),
      target: { type: 'session', id: family._id.toString() },
      context,
    });
    throw unauthenticated(
      'REFRESH_TOKEN_REUSED',
      'This session was ended for your security. Please sign in again.',
    );
  }

  /** Session must exist, belong to the user, be unrevoked and unexpired. */
  async assertActive(sessionId: string, userId: string): Promise<void> {
    const session = await SessionModel.findOne({ _id: sessionId, userId })
      .select('revokedAt expiresAt')
      .lean();
    if (!session) throw unauthenticated('INVALID_SESSION', 'Your session is no longer valid');
    if (session.revokedAt) throw unauthenticated('SESSION_REVOKED', 'This session was signed out');
    if (session.expiresAt <= new Date())
      throw unauthenticated('SESSION_EXPIRED', 'Your session has expired');
  }

  /** Revokes one session. Returns false if it was not active (already revoked or someone else's). */
  async revoke(
    target: { sessionId: Types.ObjectId | string; userId: Types.ObjectId | string },
    reason: SessionRevokeReason,
    session?: ClientSession,
  ): Promise<boolean> {
    const result = await SessionModel.updateOne(
      { _id: target.sessionId, userId: target.userId, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: reason } },
      { session },
    );
    return result.modifiedCount === 1;
  }

  /** Revokes every active session of a user, optionally keeping one. Returns the count. */
  async revokeAll(
    userId: Types.ObjectId | string,
    reason: SessionRevokeReason,
    options: { exceptSessionId?: string; session?: ClientSession } = {},
  ): Promise<number> {
    const result = await SessionModel.updateMany(
      {
        userId,
        revokedAt: null,
        ...(options.exceptSessionId && { _id: { $ne: options.exceptSessionId } }),
      },
      { $set: { revokedAt: new Date(), revokedReason: reason } },
      { session: options.session },
    );
    return result.modifiedCount;
  }

  /** Revokes the session a refresh token belongs to (logout via cookie). */
  async revokeByRefreshToken(
    refreshToken: string,
    reason: SessionRevokeReason,
  ): Promise<string | null> {
    const session = await SessionModel.findOneAndUpdate(
      { refreshTokenHash: this.hash(refreshToken), revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: reason } },
    )
      .select('userId')
      .lean();
    return session ? session.userId.toString() : null;
  }

  async listActive(userId: string, currentSessionId: string): Promise<SessionSummary[]> {
    const sessions = await SessionModel.find({
      userId,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    })
      .sort({ lastUsedAt: -1 })
      .lean();
    return sessions.map((s) => ({
      id: s._id.toString(),
      current: s._id.toString() === currentSessionId,
      authMethod: s.authMethod,
      device: {
        browser: s.device?.browser ?? 'Unknown browser',
        os: s.device?.os ?? 'Unknown OS',
        type: s.device?.type ?? 'unknown',
      },
      ipAddress: s.ipAddress ?? null,
      createdAt: s.createdAt.toISOString(),
      lastUsedAt: s.lastUsedAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
    }));
  }
}
