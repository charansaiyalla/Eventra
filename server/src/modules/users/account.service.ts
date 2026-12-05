import type { AuthUser, AvatarUploadSignature, ProfileUpdate } from '@eventra/shared';
import mongoose, { type Types } from 'mongoose';

import type { AppConfig } from '../../config/app.config.js';
import { runInTransaction } from '../../infrastructure/database/transaction.js';
import type { EmailService } from '../../infrastructure/email/email.service.js';
import {
  confirmEmailChangeTemplate,
  deletionRequestedTemplate,
} from '../../infrastructure/email/templates/account-emails.js';
import { mediaFolder, type MediaService } from '../../infrastructure/media/cloudinary.js';
import { AppError } from '../../utils/app-error.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import type { AuthService } from '../auth/auth.service.js';
import { hashPassword, verifyPassword } from '../auth/security/password.js';
import type { SessionService } from '../auth/session.service.js';
import {
  invalidTokenError,
  type VerificationTokenService,
} from '../auth/verification-token.service.js';

import { normalizeEmail, UserModel } from './user.model.js';

/** Days between a deletion request and anonymization (support can restore within it). */
export const DELETION_GRACE_DAYS = 30;

/**
 * Returns a reason the account can't be deleted yet (e.g. "sole owner of an
 * organization"), or null. Registered by other modules.
 */
export type DeletionBlocker = (userId: string) => Promise<string | null>;

const wrongPassword = () =>
  new AppError({
    statusCode: 401,
    code: 'INVALID_PASSWORD',
    message: 'Your current password is incorrect',
  });

export class AccountService {
  private readonly deletionBlockers: DeletionBlocker[] = [];

  constructor(
    private readonly config: AppConfig,
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly tokens: VerificationTokenService,
    private readonly email: EmailService,
    private readonly media: MediaService,
    private readonly audit: AuditService,
  ) {}

  registerDeletionBlocker(blocker: DeletionBlocker): void {
    this.deletionBlockers.push(blocker);
  }

  private async loadWithSecrets(userId: string) {
    const user = await UserModel.findById(userId).select('+passwordHash +googleId');
    if (!user)
      throw new AppError({ statusCode: 404, code: 'USER_NOT_FOUND', message: 'Account not found' });
    return user;
  }

  /** Re-authentication for sensitive changes: the current password, or for
   * Google-only accounts (no password) the account's own email typed back. */
  private async confirmIdentity(
    user: { passwordHash?: string | null; email: string },
    proof: { password?: string; confirmEmail?: string },
  ): Promise<void> {
    if (user.passwordHash) {
      if (!proof.password || !(await verifyPassword(user.passwordHash, proof.password)))
        throw wrongPassword();
      return;
    }
    if (!proof.confirmEmail || normalizeEmail(proof.confirmEmail) !== user.email) {
      throw new AppError({
        statusCode: 400,
        code: 'CONFIRMATION_MISMATCH',
        message: 'Type your account email address to confirm',
      });
    }
  }

  // --- Profile -----------------------------------------------------------------

  /** Only allow-listed fields reach this method (the request schema is strict). */
  async updateProfile(
    userId: string,
    changes: ProfileUpdate,
    context: RequestContext,
  ): Promise<AuthUser> {
    const set: Record<string, unknown> = {};
    for (const key of ['name', 'phone', 'city', 'countryCode', 'bio'] as const) {
      if (changes[key] !== undefined) set[key] = changes[key];
    }
    if (Object.keys(set).length > 0) {
      await UserModel.updateOne({ _id: userId }, { $set: set });
      await this.audit.record({
        action: 'user.profile_updated',
        actorUserId: userId,
        metadata: { fields: Object.keys(set) },
        context,
      });
    }
    return this.auth.serializeUser(userId);
  }

  createAvatarUpload(userId: string): AvatarUploadSignature {
    return this.media.createUploadSignature(mediaFolder('avatars', userId));
  }

  async setAvatar(
    userId: string,
    image: { publicId: string; version?: number },
    context: RequestContext,
  ) {
    this.media.assertOwnedImage(mediaFolder('avatars', userId), image.publicId);
    await UserModel.updateOne(
      { _id: userId },
      {
        $set: {
          avatar: {
            provider: 'cloudinary',
            publicId: image.publicId,
            version: image.version ?? null,
          },
        },
      },
    );
    await this.audit.record({ action: 'user.avatar_updated', actorUserId: userId, context });
    return this.auth.serializeUser(userId);
  }

  async removeAvatar(userId: string, context: RequestContext) {
    await UserModel.updateOne({ _id: userId }, { $set: { avatar: null } });
    await this.audit.record({ action: 'user.avatar_removed', actorUserId: userId, context });
    return this.auth.serializeUser(userId);
  }

  // --- Email change --------------------------------------------------------------

  /**
   * Sends a confirmation link to the NEW address; nothing changes until it is
   * followed. If the address is already taken, nothing is sent and the
   * response is the same (the address owner's privacy is preserved).
   */
  async requestEmailChange(
    userId: string,
    input: { newEmail: string; password?: string; confirmEmail?: string },
    context: RequestContext,
  ): Promise<void> {
    const user = await this.loadWithSecrets(userId);
    await this.confirmIdentity(user, input);

    const newEmail = normalizeEmail(input.newEmail);
    if (newEmail === user.email) {
      throw new AppError({
        statusCode: 400,
        code: 'EMAIL_UNCHANGED',
        message: 'This is already your email address',
      });
    }
    if (await UserModel.exists({ email: newEmail })) return;

    const issued = await this.tokens.issue({
      userId: user._id,
      purpose: 'email_change',
      ttlMs: this.config.auth.emailChangeTtlMs,
      email: newEmail,
    });
    await this.audit.record({
      action: 'user.email_change_requested',
      actorUserId: userId,
      context,
    });
    const url = new URL('/confirm-email', this.config.clientUrl);
    url.hash = `token=${issued.token}`;
    await this.email.send({
      to: newEmail,
      category: 'email_change',
      idempotencyKey: `email-change:${issued.id}`,
      email: confirmEmailChangeTemplate({
        name: user.name,
        newEmail,
        url: url.toString(),
        expiresInMinutes: Math.round(this.config.auth.emailChangeTtlMs / 60_000),
      }),
    });
  }

  /** Applies the change; the old address is notified. Duplicates lose to the unique index. */
  async confirmEmailChange(token: string, context: RequestContext): Promise<{ email: string }> {
    let previous: { _id: Types.ObjectId; email: string; name: string } | null = null;
    let newEmail = '';
    try {
      await runInTransaction(async (session) => {
        const consumed = await this.tokens.consume(token, 'email_change', session);
        if (!consumed.email) throw invalidTokenError();
        newEmail = consumed.email;
        previous = await UserModel.findOneAndUpdate(
          { _id: consumed.userId, status: 'active' },
          { $set: { email: newEmail, emailVerifiedAt: new Date() } },
          { session },
        )
          .select('email name')
          .lean();
        if (!previous) throw invalidTokenError();
        await this.audit.record(
          { action: 'user.email_changed', actorUserId: consumed.userId.toString(), context },
          session,
        );
      });
    } catch (err) {
      if (err instanceof mongoose.mongo.MongoServerError && err.code === 11000) {
        throw new AppError({
          statusCode: 409,
          code: 'EMAIL_IN_USE',
          message: 'That email address is now used by another account',
        });
      }
      throw err;
    }

    const old = previous as { _id: Types.ObjectId; email: string; name: string } | null;
    if (old) {
      await this.auth.sendSecurityNotice(old, {
        title: 'Your email address was changed',
        message: `The email for your account was changed to ${newEmail}. You'll sign in with the new address from now on.`,
        key: `email-changed:${old._id.toString()}:${newEmail}`,
      });
    }
    return { email: newEmail };
  }

  // --- Password ----------------------------------------------------------------------

  /**
   * Requires the current password. Keeps the current session and revokes all
   * others (a changed password should lock out anyone else using the old one).
   */
  async changePassword(
    auth: { userId: string; sessionId: string },
    input: { currentPassword: string; newPassword: string },
    context: RequestContext,
  ): Promise<{ revokedSessions: number }> {
    const user = await this.loadWithSecrets(auth.userId);
    if (!user.passwordHash) {
      throw new AppError({
        statusCode: 409,
        code: 'PASSWORD_NOT_SET',
        message: 'Your account uses Google sign-in. Use "Forgot password" to set a password.',
      });
    }
    if (!(await verifyPassword(user.passwordHash, input.currentPassword))) throw wrongPassword();
    if (await verifyPassword(user.passwordHash, input.newPassword)) {
      throw new AppError({
        statusCode: 400,
        code: 'PASSWORD_UNCHANGED',
        message: 'Choose a password different from your current one',
      });
    }

    const passwordHash = await hashPassword(input.newPassword);
    const revoked = await runInTransaction(async (session) => {
      await UserModel.updateOne(
        { _id: user._id },
        { $set: { passwordHash, 'security.passwordChangedAt': new Date() } },
        { session },
      );
      const count = await this.sessions.revokeAll(user._id, 'password_changed', {
        exceptSessionId: auth.sessionId,
        session,
      });
      await this.audit.record(
        {
          action: 'user.password_changed',
          actorUserId: auth.userId,
          metadata: { revokedSessions: count },
          context,
        },
        session,
      );
      return count;
    });

    await this.auth.sendSecurityNotice(user, {
      title: 'Your password was changed',
      message: 'The password for your account was just changed. Other devices were signed out.',
      key: `password-changed:${auth.userId}:${Date.now()}`,
    });
    return { revokedSessions: revoked };
  }

  // --- Deletion --------------------------------------------------------------------------

  /**
   * Deactivates the account immediately (no sign-in, all sessions revoked) and
   * schedules anonymization after a grace period. Nothing is cascaded: bookings,
   * payments and audit history keep referencing the (later anonymized) user.
   */
  async requestDeletion(
    userId: string,
    proof: { password?: string; confirmEmail?: string },
    context: RequestContext,
  ): Promise<{ scheduledFor: string }> {
    const user = await this.loadWithSecrets(userId);
    await this.confirmIdentity(user, proof);

    for (const blocker of this.deletionBlockers) {
      const reason = await blocker(userId);
      if (reason)
        throw new AppError({ statusCode: 409, code: 'DELETION_BLOCKED', message: reason });
    }

    const now = new Date();
    const scheduledFor = new Date(now.getTime() + DELETION_GRACE_DAYS * 24 * 3_600_000);
    await runInTransaction(async (session) => {
      await UserModel.updateOne(
        { _id: user._id, status: 'active' },
        {
          $set: {
            status: 'deactivated',
            deletionRequestedAt: now,
            deletionScheduledFor: scheduledFor,
          },
        },
        { session },
      );
      await this.sessions.revokeAll(user._id, 'account_deactivated', { session });
      await this.audit.record(
        { action: 'user.deletion_requested', actorUserId: userId, context },
        session,
      );
    });

    await this.email.send({
      to: user.email,
      category: 'account_deletion',
      idempotencyKey: `deletion-requested:${userId}`,
      email: deletionRequestedTemplate({ name: user.name, scheduledFor }),
    });
    return { scheduledFor: scheduledFor.toISOString() };
  }

  /**
   * Irreversibly removes personal data while keeping the user document (and
   * its ID) so retained financial and audit records stay consistent. Intended
   * for a scheduled job once `deletionScheduledFor` has passed.
   */
  async anonymize(userId: string): Promise<boolean> {
    const placeholder = `deleted+${userId}@deleted.invalid`;
    const result = await UserModel.updateOne(
      {
        _id: userId,
        status: 'deactivated',
        deletionScheduledFor: { $lte: new Date() },
        anonymizedAt: null,
      },
      {
        $set: {
          name: 'Deleted user',
          email: placeholder,
          passwordHash: null,
          phone: null,
          city: null,
          countryCode: null,
          bio: null,
          avatar: null,
          anonymizedAt: new Date(),
        },
        $unset: { googleId: 1 },
      },
    );
    if (result.modifiedCount === 1) {
      await this.audit.record({ action: 'user.anonymized', target: { type: 'user', id: userId } });
      return true;
    }
    return false;
  }
}
