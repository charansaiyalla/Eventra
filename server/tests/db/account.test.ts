import { createHash } from 'node:crypto';

import type { ApiErrorResponse, AuthUser, AvatarUploadSignature } from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuditLogModel } from '../../src/modules/audit/audit-log.model.js';
import { SessionModel } from '../../src/modules/auth/session.model.js';
import { UserModel } from '../../src/modules/users/user.model.js';

import {
  DEFAULT_PASSWORD,
  bearer,
  createAuthHarness,
  login,
  signUpAndLogin,
  tokenFromEmail,
  type AuthHarness,
  type SignedIn,
} from './helpers/auth-harness.js';
import { useTestDatabase } from './helpers/db.js';

useTestDatabase('account');

const CLOUDINARY = {
  cloudName: 'eventra-test',
  apiKey: '123456789',
  apiSecret: 'test-cloudinary-secret',
};

let h: AuthHarness;
let me: SignedIn;
beforeEach(async () => {
  h = createAuthHarness();
  me = await signUpAndLogin(h, 'owner@example.com', { name: 'Asha Verma' });
});

const errorCode = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const userOf = (res: request.Response) => (res.body as { data: AuthUser }).data;

describe('profile', () => {
  it('returns the profile without any credential or internal fields', async () => {
    const res = await request(h.app).get('/api/v1/users/me').set(bearer(me)).expect(200);

    expect(userOf(res)).toMatchObject({
      name: 'Asha Verma',
      email: 'owner@example.com',
      emailVerified: true,
      avatarUrl: null,
      phone: null,
    });
    expect(Date.parse(userOf(res).createdAt)).not.toBeNaN();
    expect(res.text).not.toMatch(/passwordHash|security|googleId|argon2|__v/);
  });

  it('updates and normalizes editable fields', async () => {
    const res = await request(h.app)
      .patch('/api/v1/users/me')
      .set(bearer(me))
      .send({
        name: '  Asha V. ',
        phone: '+919876543210',
        city: 'Hyderabad',
        countryCode: 'in',
        bio: '',
      })
      .expect(200);

    expect(userOf(res)).toMatchObject({
      name: 'Asha V.',
      phone: '+919876543210',
      city: 'Hyderabad',
      countryCode: 'IN',
      bio: null,
    });
    expect(await AuditLogModel.countDocuments({ action: 'user.profile_updated' })).toBe(1);
  });

  it('rejects attempts to change protected fields and leaves the account untouched', async () => {
    for (const body of [
      { email: 'evil@example.com' },
      { platformRole: 'super_admin' },
      { status: 'active', name: 'Ok' },
      { emailVerifiedAt: null },
      { passwordHash: 'x' },
    ]) {
      const res = await request(h.app)
        .patch('/api/v1/users/me')
        .set(bearer(me))
        .send(body)
        .expect(400);
      expect(errorCode(res)).toBe('VALIDATION_ERROR');
    }

    const user = await UserModel.findOne({ _id: me.user.id }).lean();
    expect(user).toMatchObject({
      email: 'owner@example.com',
      platformRole: 'user',
      name: 'Asha Verma',
    });
  });

  it('validates phone and country formats', async () => {
    const res = await request(h.app)
      .patch('/api/v1/users/me')
      .set(bearer(me))
      .send({ phone: '98765', countryCode: 'IND' })
      .expect(400);

    const paths = ((res.body as ApiErrorResponse).error.details as { path: string }[]).map(
      (d) => d.path,
    );
    expect(paths).toEqual(expect.arrayContaining(['phone', 'countryCode']));
  });

  it('requires authentication', async () => {
    await request(h.app).get('/api/v1/users/me').expect(401);
    await request(h.app).patch('/api/v1/users/me').send({ name: 'X' }).expect(401);
  });
});

describe('avatar', () => {
  it('reports uploads as unavailable when Cloudinary is not configured', async () => {
    const res = await request(h.app)
      .post('/api/v1/users/me/avatar/upload-signature')
      .set(bearer(me))
      .expect(503);
    expect(errorCode(res)).toBe('MEDIA_UPLOADS_DISABLED');
  });

  it('signs uploads into the user folder and stores only owned image references', async () => {
    const media = createAuthHarness({ media: { cloudinary: CLOUDINARY } });
    const user = await signUpAndLogin(media, 'avatar@example.com');

    const sig = await request(media.app)
      .post('/api/v1/users/me/avatar/upload-signature')
      .set(bearer(user))
      .expect(200);
    const signature = (sig.body as { data: AvatarUploadSignature }).data;
    const folder = `eventra/avatars/${user.user.id}`;
    expect(signature).toMatchObject({
      folder,
      apiKey: CLOUDINARY.apiKey,
      allowedFormats: 'jpg,jpeg,png,webp',
    });
    const expected = createHash('sha1')
      .update(
        `allowed_formats=${signature.allowedFormats}&folder=${folder}&public_id=${signature.publicId}&timestamp=${signature.timestamp}${CLOUDINARY.apiSecret}`,
      )
      .digest('hex');
    expect(signature.signature).toBe(expected);
    expect(JSON.stringify(sig.body)).not.toContain(CLOUDINARY.apiSecret);

    for (const publicId of [
      'eventra/avatars/someone-else/abcdefabcdefabcdefabcdef',
      `${folder}/../x`,
      'https://evil.example.com/a.png',
    ]) {
      const bad = await request(media.app)
        .put('/api/v1/users/me/avatar')
        .set(bearer(user))
        .send({ publicId })
        .expect(400);
      expect(errorCode(bad)).toBe('INVALID_IMAGE');
    }

    const ok = await request(media.app)
      .put('/api/v1/users/me/avatar')
      .set(bearer(user))
      .send({ publicId: `${folder}/${signature.publicId}`, version: 1700000000 })
      .expect(200);
    expect(userOf(ok).avatarUrl).toBe(
      `https://res.cloudinary.com/eventra-test/image/upload/c_fill,g_face,w_256,h_256,f_auto,q_auto/v1700000000/${folder}/${signature.publicId}`,
    );

    const removed = await request(media.app)
      .delete('/api/v1/users/me/avatar')
      .set(bearer(user))
      .expect(200);
    expect(userOf(removed).avatarUrl).toBeNull();
  });
});

describe('email change', () => {
  it('requires the current password', async () => {
    const res = await request(h.app)
      .post('/api/v1/users/me/email')
      .set(bearer(me))
      .send({ newEmail: 'new@example.com', password: 'wrong-Password-1' })
      .expect(401);
    expect(errorCode(res)).toBe('INVALID_PASSWORD');
  });

  it('changes the email only after the new address is confirmed, and notifies the old one', async () => {
    await request(h.app)
      .post('/api/v1/users/me/email')
      .set(bearer(me))
      .send({ newEmail: 'New@Example.com', password: DEFAULT_PASSWORD })
      .expect(202);
    expect((await UserModel.findById(me.user.id).lean())!.email).toBe('owner@example.com');

    const token = tokenFromEmail(h.mail, 'new@example.com', 'email_change');
    const res = await request(h.app)
      .post('/api/v1/users/me/email/confirm')
      .send({ token })
      .expect(200);

    expect((res.body as { data: { email: string } }).data.email).toBe('new@example.com');
    const user = await UserModel.findById(me.user.id).lean();
    expect(user).toMatchObject({ email: 'new@example.com' });
    expect(user!.emailVerifiedAt).toBeInstanceOf(Date);
    expect(h.mail.lastTo('owner@example.com')!.category).toBe('security_notice');
    await login(h, 'new@example.com');
    await request(h.app).post('/api/v1/users/me/email/confirm').send({ token }).expect(400);
  });

  it('does not reveal or send anything for an address that is already taken', async () => {
    await signUpAndLogin(h, 'taken@example.com');
    const before = h.mail.sent.length;

    await request(h.app)
      .post('/api/v1/users/me/email')
      .set(bearer(me))
      .send({ newEmail: 'taken@example.com', password: DEFAULT_PASSWORD })
      .expect(202);

    expect(h.mail.sent.length).toBe(before);
  });

  it('rejects confirmation if the address was claimed in the meantime', async () => {
    await request(h.app)
      .post('/api/v1/users/me/email')
      .set(bearer(me))
      .send({ newEmail: 'race@example.com', password: DEFAULT_PASSWORD })
      .expect(202);
    const token = tokenFromEmail(h.mail, 'race@example.com', 'email_change');
    await signUpAndLogin(h, 'race@example.com');

    const res = await request(h.app)
      .post('/api/v1/users/me/email/confirm')
      .send({ token })
      .expect(409);
    expect(errorCode(res)).toBe('EMAIL_IN_USE');
    expect((await UserModel.findById(me.user.id).lean())!.email).toBe('owner@example.com');
  });
});

describe('password change', () => {
  it('requires the correct current password and a different new one', async () => {
    const wrong = await request(h.app)
      .post('/api/v1/users/me/password')
      .set(bearer(me))
      .send({
        currentPassword: 'nope-Nope-1',
        newPassword: 'brand-New-pass-42',
        confirmPassword: 'brand-New-pass-42',
      })
      .expect(401);
    const same = await request(h.app)
      .post('/api/v1/users/me/password')
      .set(bearer(me))
      .send({
        currentPassword: DEFAULT_PASSWORD,
        newPassword: DEFAULT_PASSWORD,
        confirmPassword: DEFAULT_PASSWORD,
      })
      .expect(400);

    expect(errorCode(wrong)).toBe('INVALID_PASSWORD');
    expect(errorCode(same)).toBe('PASSWORD_UNCHANGED');
  });

  it('updates the hash, keeps this session, signs out other devices and notifies the user', async () => {
    const otherDevice = await login(h, 'owner@example.com');

    const res = await request(h.app)
      .post('/api/v1/users/me/password')
      .set(bearer(me))
      .send({
        currentPassword: DEFAULT_PASSWORD,
        newPassword: 'brand-New-pass-42',
        confirmPassword: 'brand-New-pass-42',
      })
      .expect(200);

    expect((res.body as { data: { revokedSessions: number } }).data.revokedSessions).toBe(1);
    await request(h.app).get('/api/v1/users/me').set(bearer(me)).expect(200);
    await request(h.app).get('/api/v1/users/me').set(bearer(otherDevice)).expect(401);
    await login(h, 'owner@example.com', 'brand-New-pass-42');
    const stored = await UserModel.findById(me.user.id).select('+passwordHash').lean();
    expect(stored!.passwordHash).toMatch(/^\$argon2id\$/);
    expect(h.mail.lastTo('owner@example.com')!.text).toContain(
      'password for your account was just changed',
    );
  });

  it('points Google-only accounts to the reset flow', async () => {
    const credential = h.google.issue({
      subject: 'g-1',
      email: 'google.only@example.com',
      emailVerified: true,
      name: 'G',
    });
    const google = await request(h.app)
      .post('/api/v1/auth/google')
      .send({ credential })
      .expect(200);
    const token = (google.body as { data: { accessToken: string } }).data.accessToken;

    const res = await request(h.app)
      .post('/api/v1/users/me/password')
      .set('Authorization', `Bearer ${token}`)
      .send({
        currentPassword: 'anything',
        newPassword: 'brand-New-pass-42',
        confirmPassword: 'brand-New-pass-42',
      })
      .expect(409);
    expect(errorCode(res)).toBe('PASSWORD_NOT_SET');
  });
});

describe('sessions', () => {
  it('signs out all other devices but keeps the current one', async () => {
    const phone = await login(h, 'owner@example.com');
    const tablet = await login(h, 'owner@example.com');

    await request(h.app).delete('/api/v1/auth/sessions').set(bearer(me)).expect(200);

    await request(h.app).get('/api/v1/users/me').set(bearer(me)).expect(200);
    await request(h.app).get('/api/v1/users/me').set(bearer(phone)).expect(401);
    await request(h.app).get('/api/v1/users/me').set(bearer(tablet)).expect(401);
  });
});

describe('account deletion', () => {
  it('requires typed confirmation and re-authentication', async () => {
    const noConfirm = await request(h.app)
      .post('/api/v1/users/me/deletion')
      .set(bearer(me))
      .send({ password: DEFAULT_PASSWORD })
      .expect(400);
    const wrong = await request(h.app)
      .post('/api/v1/users/me/deletion')
      .set(bearer(me))
      .send({ password: 'wrong-Password-1', confirmation: 'DELETE' })
      .expect(401);

    expect(errorCode(noConfirm)).toBe('VALIDATION_ERROR');
    expect(errorCode(wrong)).toBe('INVALID_PASSWORD');
    expect((await UserModel.findById(me.user.id).lean())!.status).toBe('active');
  });

  it('deactivates the account, revokes sessions and schedules anonymization without deleting records', async () => {
    const res = await request(h.app)
      .post('/api/v1/users/me/deletion')
      .set(bearer(me))
      .send({ password: DEFAULT_PASSWORD, confirmation: 'DELETE' })
      .expect(200);

    const scheduledFor = Date.parse(
      (res.body as { data: { scheduledFor: string } }).data.scheduledFor,
    );
    expect(scheduledFor).toBeGreaterThan(Date.now() + 29 * 24 * 3_600_000);
    const user = await UserModel.findById(me.user.id).lean();
    expect(user).toMatchObject({ status: 'deactivated', email: 'owner@example.com' });
    expect(await SessionModel.countDocuments({ userId: me.user.id, revokedAt: null })).toBe(0);
    await request(h.app).get('/api/v1/users/me').set(bearer(me)).expect(401);

    const relogin = await request(h.app)
      .post('/api/v1/auth/login')
      .send({ email: 'owner@example.com', password: DEFAULT_PASSWORD })
      .expect(403);
    expect(errorCode(relogin)).toBe('ACCOUNT_DISABLED');
    expect(await AuditLogModel.countDocuments({ actorUserId: me.user.id })).toBeGreaterThan(0);
  });

  it('anonymizes personal data only after the grace period, keeping the user id', async () => {
    await request(h.app)
      .patch('/api/v1/users/me')
      .set(bearer(me))
      .send({ phone: '+919876543210' })
      .expect(200);
    await request(h.app)
      .post('/api/v1/users/me/deletion')
      .set(bearer(me))
      .send({ password: DEFAULT_PASSWORD, confirmation: 'DELETE' })
      .expect(200);

    expect(await h.services.accounts.anonymize(me.user.id)).toBe(false); // still in grace period

    await UserModel.updateOne(
      { _id: me.user.id },
      { $set: { deletionScheduledFor: new Date(Date.now() - 1000) } },
    );
    expect(await h.services.accounts.anonymize(me.user.id)).toBe(true);

    const user = await UserModel.findById(me.user.id).select('+passwordHash').lean();
    expect(user).toMatchObject({
      name: 'Deleted user',
      phone: null,
      passwordHash: null,
      status: 'deactivated',
    });
    expect(user!.email).toBe(`deleted+${me.user.id}@deleted.invalid`);
    expect(user!.anonymizedAt).toBeInstanceOf(Date);
  });

  it('is blocked while another module reports a reason', async () => {
    h.services.accounts.registerDeletionBlocker(() =>
      Promise.resolve('Transfer ownership of your organization first'),
    );

    const res = await request(h.app)
      .post('/api/v1/users/me/deletion')
      .set(bearer(me))
      .send({ password: DEFAULT_PASSWORD, confirmation: 'DELETE' })
      .expect(409);

    expect(res.body).toMatchObject({
      message: 'Transfer ownership of your organization first',
      error: { code: 'DELETION_BLOCKED' },
    });
  });
});
