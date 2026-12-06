import type { ClientSession, Types } from 'mongoose';

import { AppError } from '../../utils/app-error.js';

import { generateOpaqueToken, hashToken } from './security/tokens.js';
import {
  VerificationTokenModel,
  type TokenPurpose,
  type VerificationToken,
} from './verification-token.model.js';

export const invalidTokenError = () =>
  new AppError({
    statusCode: 400,
    code: 'INVALID_TOKEN',
    message: 'This link is invalid or has already been used',
  });

export const expiredTokenError = () =>
  new AppError({
    statusCode: 400,
    code: 'TOKEN_EXPIRED',
    message: 'This link has expired. Request a new one.',
  });

export type ConsumedToken = VerificationToken & { _id: Types.ObjectId };

/** Issues and consumes single-use, expiring email tokens (stored as HMAC hashes). */
export class VerificationTokenService {
  constructor(private readonly hashSecret: string) {}

  private hash(purpose: TokenPurpose, token: string): string {
    return hashToken(this.hashSecret, `email-token:${purpose}`, token);
  }

  /** Invalidates outstanding tokens of this purpose, then issues a new one. Returns the plaintext once. */
  async issue(
    input: { userId: Types.ObjectId | string; purpose: TokenPurpose; ttlMs: number; email: string },
    session?: ClientSession,
  ): Promise<{ token: string; id: string }> {
    const now = new Date();
    await VerificationTokenModel.updateMany(
      { userId: input.userId, purpose: input.purpose, consumedAt: null },
      { $set: { consumedAt: now } },
      { session },
    );
    const token = generateOpaqueToken();
    const [doc] = await VerificationTokenModel.create(
      [
        {
          userId: input.userId,
          purpose: input.purpose,
          tokenHash: this.hash(input.purpose, token),
          expiresAt: new Date(now.getTime() + input.ttlMs),
          email: input.email,
        },
      ],
      { session },
    );
    return { token, id: doc!._id.toString() };
  }

  /** Most recent token of a purpose for a user (to throttle re-sends). */
  latestIssuedAt(userId: Types.ObjectId | string, purpose: TokenPurpose): Promise<Date | null> {
    return VerificationTokenModel.findOne({ userId, purpose })
      .sort({ createdAt: -1 })
      .select('createdAt')
      .lean()
      .then((doc) => doc?.createdAt ?? null);
  }

  /** Finds a token by its plaintext regardless of state (for idempotent verification). */
  find(token: string, purpose: TokenPurpose): Promise<ConsumedToken | null> {
    return VerificationTokenModel.findOne({ tokenHash: this.hash(purpose, token), purpose }).lean();
  }

  /**
   * Atomically marks a valid token as used. Exactly one concurrent caller
   * succeeds; the others get INVALID_TOKEN.
   */
  async consume(
    token: string,
    purpose: TokenPurpose,
    session?: ClientSession,
  ): Promise<ConsumedToken> {
    const tokenHash = this.hash(purpose, token);
    const now = new Date();
    const consumed = await VerificationTokenModel.findOneAndUpdate(
      { tokenHash, purpose, consumedAt: null, expiresAt: { $gt: now } },
      { $set: { consumedAt: now } },
      { session, returnDocument: 'after' },
    ).lean();
    if (consumed) return consumed;

    const existing = await VerificationTokenModel.findOne({ tokenHash, purpose })
      .session(session ?? null)
      .lean();
    if (existing && !existing.consumedAt && existing.expiresAt <= now) throw expiredTokenError();
    throw invalidTokenError();
  }
}
