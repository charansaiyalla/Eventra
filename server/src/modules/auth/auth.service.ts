import type { AuthUser } from '@eventra/shared';
import mongoose, { type Types } from 'mongoose';
import type { Logger } from 'pino';

import type { AppConfig } from '../../config/app.config.js';
import { runInTransaction } from '../../infrastructure/database/transaction.js';
import type { EmailService } from '../../infrastructure/email/email.service.js';
import {
  accountExistsTemplate,
  passwordResetTemplate,
  securityNoticeTemplate,
  verifyEmailTemplate,
} from '../../infrastructure/email/templates/auth-emails.js';
import { AppError } from '../../utils/app-error.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import { normalizeEmail, UserModel, type UserDocument } from '../users/user.model.js';
import { toAuthUser } from '../users/user.serializer.js';

import type { GoogleTokenVerifier } from './google-verifier.js';
import { hashPassword, verifyAgainstDummy, verifyPassword } from './security/password.js';
import type { IssuedSession, SessionService } from './session.service.js';
import { invalidTokenError, type VerificationTokenService } from './verification-token.service.js';

export interface AuthResult extends IssuedSession {
  user: AuthUser;
}

/** Minimum time between two emails of the same kind to the same account. */
const RESEND_THROTTLE_MS = 60_000;

const invalidCredentials = () =>
  new AppError({
    statusCode: 401,
    code: 'INVALID_CREDENTIALS',
    message: 'Incorrect email or password',
  });

function isDuplicateKeyError(err: unknown): boolean {
  return err instanceof mongoose.mongo.MongoServerError && err.code === 11000;
}

export class AuthService {
  constructor(
    private readonly config: AppConfig,
    private readonly sessions: SessionService,
    private readonly tokens: VerificationTokenService,
    private readonly email: EmailService,
    private readonly google: GoogleTokenVerifier,
    private readonly audit: AuditService,
    private readonly logger: Logger,
  ) {}

  private url(path: string, token?: string): string {
    const url = new URL(path, this.config.clientUrl);
    // Tokens travel in the fragment: never sent to servers or logged by proxies.
    if (token) url.hash = `token=${token}`;
    return url.toString();
  }

  private registrationGuard: () => Promise<void> = () => Promise.resolve();

  /** Platform settings can close sign-ups (Module 24). Existing accounts still sign in. */
  setRegistrationGuard(guard: () => Promise<void>): void {
    this.registrationGuard = guard;
  }

  async serializeUser(userId: Types.ObjectId | string): Promise<AuthUser> {
    const user = await UserModel.findById(userId).select('+passwordHash +googleId').lean();
    if (!user)
      throw new AppError({ statusCode: 404, code: 'USER_NOT_FOUND', message: 'Account not found' });
    return toAuthUser(user, {
      hasPassword: Boolean(user.passwordHash),
      googleLinked: Boolean(user.googleId),
      cloudName: this.config.media.cloudinary?.cloudName,
    });
  }

  // --- Registration & verification ------------------------------------------

  /**
   * Always resolves the same way whether or not the email is registered, so
   * the response can't be used to discover accounts. An existing owner gets an
   * email telling them, instead of a second account.
   */
  async register(
    input: { name: string; email: string; password: string },
    context: RequestContext,
  ): Promise<void> {
    await this.registrationGuard();
    const email = normalizeEmail(input.email);
    // Hash before looking anything up: equal timing for new and existing emails.
    const passwordHash = await hashPassword(input.password);

    const existing = await UserModel.findOne({ email }).select('_id').lean();
    if (existing) {
      await this.notifyExistingAccount(existing._id);
      return;
    }

    let created: { userId: Types.ObjectId; tokenId: string; token: string };
    try {
      created = await runInTransaction(async (session) => {
        const [user] = await UserModel.create(
          [{ name: input.name, email, passwordHash, termsAcceptedAt: new Date() }],
          { session },
        );
        const issued = await this.tokens.issue(
          {
            userId: user!._id,
            purpose: 'email_verification',
            ttlMs: this.config.auth.emailVerificationTtlMs,
            email,
          },
          session,
        );
        await this.audit.record(
          { action: 'auth.register', actorUserId: user!._id.toString(), context },
          session,
        );
        return { userId: user!._id, tokenId: issued.id, token: issued.token };
      });
    } catch (err) {
      // Concurrent registration of the same email: the unique index decided.
      if (!isDuplicateKeyError(err)) throw err;
      return;
    }

    await this.email.send({
      to: email,
      category: 'email_verification',
      idempotencyKey: `email-verification:${created.tokenId}`,
      email: verifyEmailTemplate({
        name: input.name,
        url: this.url('/verify-email', created.token),
        expiresInHours: Math.round(this.config.auth.emailVerificationTtlMs / 3_600_000),
      }),
    });
  }

  private async notifyExistingAccount(userId: Types.ObjectId): Promise<void> {
    const user = await UserModel.findById(userId).select('+passwordHash').lean();
    if (!user) return;
    // Unverified password account: re-send verification (the original email may be lost).
    if (!user.emailVerifiedAt && user.passwordHash) {
      await this.sendVerification(user._id, user.email, user.name);
      return;
    }
    await this.email.send({
      to: user.email,
      category: 'account_exists',
      idempotencyKey: `account-exists:${user._id.toString()}:${Math.floor(Date.now() / RESEND_THROTTLE_MS)}`,
      email: accountExistsTemplate({
        name: user.name,
        loginUrl: this.url('/login'),
        resetUrl: this.url('/forgot-password'),
      }),
    });
  }

  private async sendVerification(
    userId: Types.ObjectId,
    email: string,
    name: string,
  ): Promise<void> {
    const last = await this.tokens.latestIssuedAt(userId, 'email_verification');
    if (last && Date.now() - last.getTime() < RESEND_THROTTLE_MS) return;

    const issued = await this.tokens.issue({
      userId,
      purpose: 'email_verification',
      ttlMs: this.config.auth.emailVerificationTtlMs,
      email,
    });
    await this.email.send({
      to: email,
      category: 'email_verification',
      idempotencyKey: `email-verification:${issued.id}`,
      email: verifyEmailTemplate({
        name,
        url: this.url('/verify-email', issued.token),
        expiresInHours: Math.round(this.config.auth.emailVerificationTtlMs / 3_600_000),
      }),
    });
  }

  /** Generic response whether or not the email exists or is already verified. */
  async resendVerification(rawEmail: string): Promise<void> {
    const user = await UserModel.findOne({ email: normalizeEmail(rawEmail) })
      .select('+passwordHash')
      .lean();
    if (!user || user.emailVerifiedAt || user.status !== 'active') return;
    await this.sendVerification(user._id, user.email, user.name);
  }

  /**
   * Idempotent: a token that was already used for this (still-matching,
   * verified) address reports success again instead of an error.
   */
  async verifyEmail(token: string, context: RequestContext): Promise<{ alreadyVerified: boolean }> {
    const found = await this.tokens.find(token, 'email_verification');
    if (!found) throw invalidTokenError();

    if (found.consumedAt) {
      const user = await UserModel.findById(found.userId).select('email emailVerifiedAt').lean();
      if (user?.emailVerifiedAt && user.email === found.email) return { alreadyVerified: true };
      throw invalidTokenError();
    }

    await runInTransaction(async (session) => {
      const consumed = await this.tokens.consume(token, 'email_verification', session);
      // Bound to the user AND the address it was sent to: a token can't verify
      // another account, nor an address changed after it was issued.
      const result = await UserModel.updateOne(
        { _id: consumed.userId, email: consumed.email, emailVerifiedAt: null },
        { $set: { emailVerifiedAt: new Date() } },
        { session },
      );
      if (result.matchedCount === 0) {
        const user = await UserModel.findById(consumed.userId)
          .select('email')
          .session(session)
          .lean();
        if (!user || user.email !== consumed.email) throw invalidTokenError();
      }
      await this.audit.record(
        { action: 'auth.email_verified', actorUserId: consumed.userId.toString(), context },
        session,
      );
    });
    return { alreadyVerified: false };
  }

  // --- Login ------------------------------------------------------------------

  async login(
    input: { email: string; password: string },
    context: RequestContext,
  ): Promise<AuthResult> {
    const email = normalizeEmail(input.email);
    const user = await UserModel.findOne({ email }).select('+passwordHash +security +googleId');

    if (!user?.passwordHash) {
      await verifyAgainstDummy(input.password);
      await this.audit.record({
        action: 'auth.login_failed',
        metadata: { reason: 'unknown_account' },
        context,
      });
      throw invalidCredentials();
    }

    const lockedUntil = user.security?.lockedUntil;
    if (lockedUntil && lockedUntil > new Date()) {
      throw new AppError({
        statusCode: 429,
        code: 'ACCOUNT_TEMPORARILY_LOCKED',
        message: 'Too many failed sign-in attempts. Try again later or reset your password.',
      });
    }

    if (!(await verifyPassword(user.passwordHash, input.password))) {
      await this.recordFailedLogin(user, context);
      throw invalidCredentials();
    }

    // Status and verification are checked only after the password, so they
    // reveal nothing to someone who doesn't know it.
    this.assertCanSignIn(user);
    if (!user.emailVerifiedAt) {
      throw new AppError({
        statusCode: 403,
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Verify your email address before signing in. Check your inbox for the link.',
      });
    }

    await UserModel.updateOne(
      { _id: user._id },
      {
        $set: {
          lastLoginAt: new Date(),
          'security.failedLoginCount': 0,
          'security.lockedUntil': null,
        },
      },
    );
    const issued = await this.sessions.create({
      userId: user._id,
      authMethod: 'password',
      context,
    });
    await this.audit.record({
      action: 'auth.login',
      actorUserId: user._id.toString(),
      target: { type: 'session', id: issued.sessionId },
      metadata: { method: 'password' },
      context,
    });
    return { ...issued, user: await this.serializeUser(user._id) };
  }

  private async recordFailedLogin(user: UserDocument, context: RequestContext): Promise<void> {
    const { maxFailedAttempts, lockDurationMs } = this.config.auth.lockout;
    const updated = await UserModel.findOneAndUpdate(
      { _id: user._id },
      { $inc: { 'security.failedLoginCount': 1 } },
      { returnDocument: 'after', projection: { security: 1 } },
    ).lean();
    const failures = updated?.security?.failedLoginCount ?? 0;
    if (failures >= maxFailedAttempts) {
      await UserModel.updateOne(
        { _id: user._id },
        {
          $set: {
            'security.failedLoginCount': 0,
            'security.lockedUntil': new Date(Date.now() + lockDurationMs),
          },
        },
      );
      await this.audit.record({
        action: 'auth.account_locked',
        actorUserId: user._id.toString(),
        context,
      });
    }
    await this.audit.record({
      action: 'auth.login_failed',
      actorUserId: user._id.toString(),
      metadata: { reason: 'wrong_password' },
      context,
    });
  }

  private assertCanSignIn(user: { status: string }): void {
    if (user.status !== 'active') {
      throw new AppError({
        statusCode: 403,
        code: 'ACCOUNT_DISABLED',
        message: 'This account is not active. Contact support if you think this is a mistake.',
      });
    }
  }

  // --- Google -----------------------------------------------------------------

  /**
   * Account resolution after cryptographic verification of the Google ID token:
   * 1. Linked Google account -> sign in.
   * 2. Same email, verified Eventra account -> link Google (both sides proved the address).
   * 3. Same email, UNVERIFIED account -> whoever registered it never proved the
   *    address; Google just did. Link Google, verify the email and remove the
   *    unproven password and sessions (prevents pre-registration account takeover).
   * 4. No account -> create a verified, Google-only account.
   */
  async loginWithGoogle(credential: string, context: RequestContext): Promise<AuthResult> {
    const identity = await this.google.verify(credential);
    if (!identity.emailVerified) {
      throw new AppError({
        statusCode: 403,
        code: 'GOOGLE_EMAIL_NOT_VERIFIED',
        message: 'Your Google account email is not verified',
      });
    }
    const email = normalizeEmail(identity.email);

    let user = await UserModel.findOne({ googleId: identity.subject }).select('+googleId');
    if (!user) {
      const byEmail = await UserModel.findOne({ email }).select('+googleId +passwordHash');
      if (byEmail?.googleId && byEmail.googleId !== identity.subject) {
        // The address is linked to a different Google account: never re-link silently.
        throw new AppError({
          statusCode: 409,
          code: 'GOOGLE_ACCOUNT_MISMATCH',
          message: 'This email is linked to a different Google account',
        });
      }
      user = byEmail
        ? await this.linkGoogle(byEmail, identity.subject, context)
        : await this.createGoogleUser(
            identity.name ?? email.split('@')[0]!,
            email,
            identity.subject,
            context,
          );
    }

    this.assertCanSignIn(user);
    await UserModel.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
    const issued = await this.sessions.create({ userId: user._id, authMethod: 'google', context });
    await this.audit.record({
      action: 'auth.login',
      actorUserId: user._id.toString(),
      target: { type: 'session', id: issued.sessionId },
      metadata: { method: 'google' },
      context,
    });
    return { ...issued, user: await this.serializeUser(user._id) };
  }

  private async linkGoogle(
    user: UserDocument,
    subject: string,
    context: RequestContext,
  ): Promise<UserDocument> {
    const wasVerified = Boolean(user.emailVerifiedAt);
    await runInTransaction(async (session) => {
      await UserModel.updateOne(
        { _id: user._id },
        wasVerified
          ? { $set: { googleId: subject } }
          : { $set: { googleId: subject, emailVerifiedAt: new Date(), passwordHash: null } },
        { session },
      );
      if (!wasVerified) {
        await this.sessions.revokeAll(user._id, 'credentials_reset', { session });
      }
      await this.audit.record(
        {
          action: wasVerified ? 'auth.google_linked' : 'auth.google_linked_credentials_reset',
          actorUserId: user._id.toString(),
          context,
        },
        session,
      );
    });
    return (await UserModel.findById(user._id))!;
  }

  private async createGoogleUser(
    name: string,
    email: string,
    subject: string,
    context: RequestContext,
  ): Promise<UserDocument> {
    await this.registrationGuard();
    try {
      return await runInTransaction(async (session) => {
        const [user] = await UserModel.create(
          [
            {
              name: name.slice(0, 80),
              email,
              googleId: subject,
              emailVerifiedAt: new Date(),
              termsAcceptedAt: new Date(),
            },
          ],
          { session },
        );
        await this.audit.record(
          {
            action: 'auth.register',
            actorUserId: user!._id.toString(),
            metadata: { method: 'google' },
            context,
          },
          session,
        );
        return user!;
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new AppError({
          statusCode: 409,
          code: 'CONCURRENT_SIGN_UP',
          message: 'Your account was just created. Please try signing in again.',
        });
      }
      throw err;
    }
  }

  // --- Refresh & logout -------------------------------------------------------

  async refresh(refreshToken: string | undefined, context: RequestContext): Promise<AuthResult> {
    const issued = await this.sessions.rotate(refreshToken, context);
    const user = await UserModel.findById(issued.userId).select('status').lean();
    if (!user || user.status !== 'active') {
      await this.sessions.revoke(
        { sessionId: issued.sessionId, userId: issued.userId },
        'account_deactivated',
      );
      throw new AppError({
        statusCode: 401,
        code: 'ACCOUNT_DISABLED',
        message: 'This account is not active',
      });
    }
    return { ...issued, user: await this.serializeUser(issued.userId) };
  }

  async logout(
    input: { refreshToken?: string; auth?: { userId: string; sessionId: string } },
    context: RequestContext,
  ): Promise<void> {
    let userId: string | null = null;
    if (input.refreshToken) {
      userId = await this.sessions.revokeByRefreshToken(input.refreshToken, 'logout');
    }
    if (!userId && input.auth) {
      await this.sessions.revoke(input.auth, 'logout');
      userId = input.auth.userId;
    }
    if (userId) await this.audit.record({ action: 'auth.logout', actorUserId: userId, context });
  }

  async logoutAll(userId: string, context: RequestContext): Promise<number> {
    const count = await this.sessions.revokeAll(userId, 'logout_all');
    await this.audit.record({
      action: 'auth.logout_all',
      actorUserId: userId,
      metadata: { count },
      context,
    });
    return count;
  }

  // --- Password reset -----------------------------------------------------------

  /** Generic response for unknown emails; never reveals whether an account exists. */
  async forgotPassword(rawEmail: string, context: RequestContext): Promise<void> {
    const user = await UserModel.findOne({ email: normalizeEmail(rawEmail) }).lean();
    if (!user || user.status !== 'active') return;

    const last = await this.tokens.latestIssuedAt(user._id, 'password_reset');
    if (last && Date.now() - last.getTime() < RESEND_THROTTLE_MS) return;

    const issued = await this.tokens.issue({
      userId: user._id,
      purpose: 'password_reset',
      ttlMs: this.config.auth.passwordResetTtlMs,
      email: user.email,
    });
    await this.audit.record({
      action: 'auth.password_reset_requested',
      actorUserId: user._id.toString(),
      context,
    });
    await this.email.send({
      to: user.email,
      category: 'password_reset',
      idempotencyKey: `password-reset:${issued.id}`,
      email: passwordResetTemplate({
        name: user.name,
        url: this.url('/reset-password', issued.token),
        expiresInMinutes: Math.round(this.config.auth.passwordResetTtlMs / 60_000),
      }),
    });
  }

  /**
   * Sets the new password, consumes the token, clears any lockout and revokes
   * every session (a reset usually means the old password was compromised).
   */
  async resetPassword(token: string, password: string, context: RequestContext): Promise<void> {
    const passwordHash = await hashPassword(password);

    const user = await runInTransaction(async (session) => {
      const consumed = await this.tokens.consume(token, 'password_reset', session);
      const updated = await UserModel.findOneAndUpdate(
        { _id: consumed.userId, email: consumed.email },
        {
          $set: {
            passwordHash,
            'security.passwordChangedAt': new Date(),
            'security.failedLoginCount': 0,
            'security.lockedUntil': null,
            // Following an emailed link proves ownership of the address.
            emailVerifiedAt: new Date(),
          },
        },
        { session, returnDocument: 'after' },
      ).lean();
      if (!updated) throw invalidTokenError();
      await this.sessions.revokeAll(updated._id, 'password_reset', { session });
      await this.audit.record(
        { action: 'auth.password_reset', actorUserId: updated._id.toString(), context },
        session,
      );
      return updated;
    });

    await this.sendSecurityNotice(user, {
      title: 'Your password was reset',
      message: 'The password for your account was just reset and all devices were signed out.',
      key: `password-reset-done:${user._id.toString()}:${Date.now()}`,
    });
  }

  async sendSecurityNotice(
    user: { _id: Types.ObjectId; email: string; name: string },
    notice: { title: string; message: string; key: string },
  ): Promise<void> {
    await this.email.send({
      to: user.email,
      category: 'security_notice',
      idempotencyKey: notice.key,
      email: securityNoticeTemplate({
        name: user.name,
        title: notice.title,
        message: notice.message,
        resetUrl: this.url('/forgot-password'),
      }),
    });
  }

  get googleEnabled(): boolean {
    return this.google.enabled;
  }

  /** Used by logs in development to warn about per-process secrets. */
  logEphemeralSecretsWarning(): void {
    if (this.config.auth.ephemeralSecrets) {
      this.logger.warn(
        'JWT secrets are not configured; using per-process secrets (sessions end on restart)',
      );
    }
  }
}
