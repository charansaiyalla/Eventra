import type { ApiErrorResponse, AuthSessionResponse } from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuditLogModel } from '../../src/modules/audit/audit-log.model.js';
import { SessionModel } from '../../src/modules/auth/session.model.js';
import { VerificationTokenModel } from '../../src/modules/auth/verification-token.model.js';
import { UserModel } from '../../src/modules/users/user.model.js';

import {
  BROWSER_HEADERS,
  DEFAULT_PASSWORD,
  bearer,
  createAuthHarness,
  login,
  refreshCookieFrom,
  registerUser,
  registerVerifiedUser,
  signUpAndLogin,
  tokenFromEmail,
  type AuthHarness,
} from './helpers/auth-harness.js';
import { useTestDatabase } from './helpers/db.js';

useTestDatabase('auth');

let h: AuthHarness;
beforeEach(() => {
  h = createAuthHarness();
});

const errorCode = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
/** Typed access to a JSON response body (supertest types it as any). */
const body = (res: request.Response) => res.body as { message: string; data: unknown };
const sessionData = (res: request.Response) => (res.body as { data: AuthSessionResponse }).data;
const refresh = (cookie: string) =>
  request(h.app).post('/api/v1/auth/refresh').set(BROWSER_HEADERS).set('Cookie', cookie);

describe('registration', () => {
  it('creates an unverified user with an Argon2id hash and emails a hashed, expiring token', async () => {
    const res = await request(h.app)
      .post('/api/v1/auth/register')
      .send({
        name: 'Asha Verma',
        email: '  Asha@Example.COM ',
        password: DEFAULT_PASSWORD,
        confirmPassword: DEFAULT_PASSWORD,
        acceptTerms: true,
      })
      .expect(202);

    expect(res.body).toMatchObject({ success: true, data: null });
    const user = await UserModel.findOne({ email: 'asha@example.com' })
      .select('+passwordHash')
      .lean();
    expect(user).toMatchObject({ name: 'Asha Verma', emailVerifiedAt: null, status: 'active' });
    expect(user!.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(user!.passwordHash).not.toContain(DEFAULT_PASSWORD);

    const token = tokenFromEmail(h.mail, 'asha@example.com', 'email_verification');
    const stored = await VerificationTokenModel.findOne({ userId: user!._id })
      .select('+tokenHash')
      .lean();
    expect(stored!.tokenHash).not.toBe(token);
    expect(stored!.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    expect(h.mail.lastTo('asha@example.com')!.html).toContain('Verify email address');
  });

  it('answers a duplicate registration identically and creates no second account', async () => {
    await registerVerifiedUser(h, { email: 'dup@example.com' });
    const first = h.mail.sent.length;

    const res = await request(h.app)
      .post('/api/v1/auth/register')
      .send({
        name: 'Intruder',
        email: 'DUP@example.com',
        password: 'Another-pass-123',
        confirmPassword: 'Another-pass-123',
        acceptTerms: true,
      })
      .expect(202);

    expect(res.body).toMatchObject({ success: true, data: null });
    expect(await UserModel.countDocuments({ email: 'dup@example.com' })).toBe(1);
    expect(h.mail.sent.length).toBe(first + 1);
    expect(h.mail.lastTo('dup@example.com')!.category).toBe('account_exists');
    // The existing password is untouched.
    await login(h, 'dup@example.com');
  });

  it('rejects weak passwords, mismatched confirmation and missing terms', async () => {
    const res = await request(h.app)
      .post('/api/v1/auth/register')
      .send({ name: 'X', email: 'weak@example.com', password: 'short', confirmPassword: 'other' })
      .expect(400);

    const paths = (res.body as ApiErrorResponse).error.details as { path: string }[];
    expect(paths.map((d) => d.path)).toEqual(expect.arrayContaining(['password', 'acceptTerms']));
    expect(await UserModel.countDocuments()).toBe(0);
  });

  it('still succeeds when the verification email fails to send', async () => {
    h.mail.failNext();
    await registerUser(h, { email: 'mailfail@example.com' });
    expect(await UserModel.countDocuments({ email: 'mailfail@example.com' })).toBe(1);
  });
});

describe('email verification', () => {
  it('blocks sign-in until the email is verified', async () => {
    await registerUser(h, { email: 'pending@example.com' });

    const res = await request(h.app)
      .post('/api/v1/auth/login')
      .send({ email: 'pending@example.com', password: DEFAULT_PASSWORD })
      .expect(403);
    expect(errorCode(res)).toBe('EMAIL_NOT_VERIFIED');
  });

  it('verifies once, then answers idempotently for the same token', async () => {
    await registerUser(h, { email: 'verify@example.com' });
    const token = tokenFromEmail(h.mail, 'verify@example.com', 'email_verification');

    const first = await request(h.app)
      .post('/api/v1/auth/verify-email')
      .send({ token })
      .expect(200);
    const again = await request(h.app)
      .post('/api/v1/auth/verify-email')
      .send({ token })
      .expect(200);

    expect(body(first).data).toEqual({ verified: true, alreadyVerified: false });
    expect(body(again).data).toEqual({ verified: true, alreadyVerified: true });
    expect(
      (await UserModel.findOne({ email: 'verify@example.com' }).lean())!.emailVerifiedAt,
    ).toBeInstanceOf(Date);
  });

  it('rejects unknown and expired tokens', async () => {
    await registerUser(h, { email: 'expired@example.com' });
    const token = tokenFromEmail(h.mail, 'expired@example.com', 'email_verification');
    await VerificationTokenModel.updateMany(
      {},
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );

    const unknown = await request(h.app)
      .post('/api/v1/auth/verify-email')
      .send({ token: 'A'.repeat(43) })
      .expect(400);
    const expired = await request(h.app)
      .post('/api/v1/auth/verify-email')
      .send({ token })
      .expect(400);

    expect(errorCode(unknown)).toBe('INVALID_TOKEN');
    expect(errorCode(expired)).toBe('TOKEN_EXPIRED');
  });

  it('cannot verify a different address than the one the token was sent to', async () => {
    await registerUser(h, { email: 'first@example.com' });
    const token = tokenFromEmail(h.mail, 'first@example.com', 'email_verification');
    await UserModel.updateOne(
      { email: 'first@example.com' },
      { $set: { email: 'changed@example.com' } },
    );

    await request(h.app).post('/api/v1/auth/verify-email').send({ token }).expect(400);
    expect(
      (await UserModel.findOne({ email: 'changed@example.com' }).lean())!.emailVerifiedAt,
    ).toBeNull();
  });

  it('resends a new link and invalidates the previous one, without revealing accounts', async () => {
    await registerUser(h, { email: 'resend@example.com' });
    const oldToken = tokenFromEmail(h.mail, 'resend@example.com', 'email_verification');
    // Native update: Mongoose treats createdAt as immutable.
    await VerificationTokenModel.collection.updateMany(
      {},
      { $set: { createdAt: new Date(Date.now() - 120_000) } },
    );

    const known = await request(h.app)
      .post('/api/v1/auth/resend-verification')
      .send({ email: 'resend@example.com' })
      .expect(202);
    const unknown = await request(h.app)
      .post('/api/v1/auth/resend-verification')
      .send({ email: 'nobody@example.com' })
      .expect(202);
    expect(body(known).message).toBe(body(unknown).message);

    const newToken = tokenFromEmail(h.mail, 'resend@example.com', 'email_verification');
    expect(newToken).not.toBe(oldToken);
    await request(h.app).post('/api/v1/auth/verify-email').send({ token: oldToken }).expect(400);
    await request(h.app).post('/api/v1/auth/verify-email').send({ token: newToken }).expect(200);
  });
});

describe('login', () => {
  it('returns an access token and sets the refresh token only as a secure HTTP-only cookie', async () => {
    await registerVerifiedUser(h, { email: 'login@example.com', name: 'Login User' });

    const res = await request(h.app)
      .post('/api/v1/auth/login')
      .send({ email: 'LOGIN@example.com', password: DEFAULT_PASSWORD })
      .expect(200);
    const data = sessionData(res);

    expect(data.user).toMatchObject({
      email: 'login@example.com',
      name: 'Login User',
      emailVerified: true,
      hasPassword: true,
    });
    expect(data.accessToken.split('.')).toHaveLength(3);
    expect(data.expiresIn).toBe(900);
    expect(JSON.stringify(res.body)).not.toMatch(/refresh|passwordHash|argon2/i);

    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('eventra_rt='),
    )!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(res.headers['cache-control']).toBe('no-store');

    const session = await SessionModel.findOne().select('+refreshTokenHash').lean();
    expect(session!.refreshTokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(cookie).not.toContain(session!.refreshTokenHash);
    expect(session).toMatchObject({ authMethod: 'password', revokedAt: null });
    expect(await AuditLogModel.countDocuments({ action: 'auth.login' })).toBe(1);
  });

  it('gives the same error for a wrong password and an unknown email', async () => {
    await registerVerifiedUser(h, { email: 'real@example.com' });

    const wrong = await request(h.app)
      .post('/api/v1/auth/login')
      .send({ email: 'real@example.com', password: 'wrong-Password-1' })
      .expect(401);
    const unknown = await request(h.app)
      .post('/api/v1/auth/login')
      .send({ email: 'ghost@example.com', password: 'wrong-Password-1' })
      .expect(401);

    expect(body(wrong).message).toBe(body(unknown).message);
    expect(errorCode(wrong)).toBe('INVALID_CREDENTIALS');
    expect(errorCode(unknown)).toBe('INVALID_CREDENTIALS');
  });

  it('locks the account after repeated failures', async () => {
    await registerVerifiedUser(h, { email: 'brute@example.com' });
    for (let i = 0; i < 5; i += 1) {
      await request(h.app)
        .post('/api/v1/auth/login')
        .send({ email: 'brute@example.com', password: `wrong-pass-${i}x` })
        .expect(401);
    }

    const locked = await request(h.app)
      .post('/api/v1/auth/login')
      .send({ email: 'brute@example.com', password: DEFAULT_PASSWORD })
      .expect(429);
    expect(errorCode(locked)).toBe('ACCOUNT_TEMPORARILY_LOCKED');
    expect(await AuditLogModel.countDocuments({ action: 'auth.account_locked' })).toBe(1);
  });

  it('rejects suspended accounts after the password check', async () => {
    await registerVerifiedUser(h, { email: 'suspended@example.com' });
    await UserModel.updateOne(
      { email: 'suspended@example.com' },
      { $set: { status: 'suspended' } },
    );

    const res = await request(h.app)
      .post('/api/v1/auth/login')
      .send({ email: 'suspended@example.com', password: DEFAULT_PASSWORD })
      .expect(403);
    expect(errorCode(res)).toBe('ACCOUNT_DISABLED');
  });

  it('rate limits credential attempts per IP and email', async () => {
    const limited = createAuthHarness({ auth: { rateLimitsEnabled: true } });
    for (let i = 0; i < 10; i += 1) {
      await request(limited.app)
        .post('/api/v1/auth/login')
        .send({ email: 'rl@example.com', password: 'x' });
    }
    const res = await request(limited.app)
      .post('/api/v1/auth/login')
      .send({ email: 'rl@example.com', password: 'x' })
      .expect(429);
    expect(errorCode(res)).toBe('RATE_LIMITED');
    expect(res.headers['retry-after']).toBeDefined();
  });
});

describe('access tokens and /me', () => {
  it('requires a valid bearer token', async () => {
    const session = await signUpAndLogin(h, 'me@example.com');

    const me = await request(h.app).get('/api/v1/auth/me').set(bearer(session)).expect(200);
    expect((body(me).data as { email: string }).email).toBe('me@example.com');

    const missing = await request(h.app).get('/api/v1/auth/me').expect(401);
    const tampered = await request(h.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${session.accessToken.slice(0, -2)}xx`)
      .expect(401);
    expect(errorCode(missing)).toBe('UNAUTHENTICATED');
    expect(errorCode(tampered)).toBe('INVALID_ACCESS_TOKEN');
  });

  it('reports an expired access token so the client can refresh', async () => {
    const shortLived = createAuthHarness({ auth: { accessTokenTtlSeconds: 1 } });
    const session = await signUpAndLogin(shortLived, 'expiring@example.com');
    await new Promise((resolve) => setTimeout(resolve, 2_100));

    const res = await request(shortLived.app)
      .get('/api/v1/auth/me')
      .set(bearer(session))
      .expect(401);
    expect(errorCode(res)).toBe('ACCESS_TOKEN_EXPIRED');
  });
});

describe('refresh token rotation', () => {
  it('rotates the refresh token and issues a new access token', async () => {
    const session = await signUpAndLogin(h, 'rotate@example.com');

    const res = await refresh(session.cookie).expect(200);
    const next = refreshCookieFrom(res)!;

    expect(next).toBeDefined();
    expect(next).not.toBe(session.cookie);
    expect(sessionData(res).accessToken).not.toBe(session.accessToken);
    await refresh(next).expect(200);
  });

  it('treats an immediate reuse (concurrent tabs) as a race without revoking', async () => {
    const session = await signUpAndLogin(h, 'race@example.com');
    const res = await refresh(session.cookie).expect(200);

    const raced = await refresh(session.cookie).expect(401);
    expect(errorCode(raced)).toBe('REFRESH_TOKEN_ROTATED');
    await refresh(refreshCookieFrom(res)!).expect(200); // session survives
  });

  it('detects reuse of a rotated token, revokes the session and records a security event', async () => {
    const strict = createAuthHarness({ auth: { refreshReuseGraceMs: 0 } });
    const session = await signUpAndLogin(strict, 'reuse@example.com');
    const rotated = await request(strict.app)
      .post('/api/v1/auth/refresh')
      .set(BROWSER_HEADERS)
      .set('Cookie', session.cookie)
      .expect(200);
    const current = refreshCookieFrom(rotated)!;
    await new Promise((resolve) => setTimeout(resolve, 10));

    const reused = await request(strict.app)
      .post('/api/v1/auth/refresh')
      .set(BROWSER_HEADERS)
      .set('Cookie', session.cookie)
      .expect(401);
    expect(errorCode(reused)).toBe('REFRESH_TOKEN_REUSED');

    // The legitimate holder is signed out too: the whole family is revoked.
    const afterRevoke = await request(strict.app)
      .post('/api/v1/auth/refresh')
      .set(BROWSER_HEADERS)
      .set('Cookie', current)
      .expect(401);
    expect(errorCode(afterRevoke)).toBe('SESSION_REVOKED');
    await request(strict.app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${sessionData(rotated).accessToken}`)
      .expect(401);
    expect(await SessionModel.countDocuments({ revokedReason: 'refresh_token_reuse' })).toBe(1);
    expect(
      await AuditLogModel.countDocuments({ action: 'auth.refresh_token_reuse_detected' }),
    ).toBe(1);
  });

  it('enforces CSRF protection on the cookie-authenticated refresh endpoint', async () => {
    const session = await signUpAndLogin(h, 'csrf@example.com');

    const noHeader = await request(h.app)
      .post('/api/v1/auth/refresh')
      .set('Origin', BROWSER_HEADERS.Origin)
      .set('Cookie', session.cookie)
      .expect(403);
    const foreign = await request(h.app)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'https://evil.example.com')
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Cookie', session.cookie);
    expect(errorCode(noHeader)).toBe('CSRF_REJECTED');
    expect(foreign.status).toBe(403); // blocked by CORS before reaching the handler
  });

  it('fails without a cookie and clears unusable cookies', async () => {
    const missing = await request(h.app)
      .post('/api/v1/auth/refresh')
      .set(BROWSER_HEADERS)
      .expect(401);
    expect(errorCode(missing)).toBe('REFRESH_TOKEN_MISSING');

    const bogus = await refresh(`eventra_rt=${'b'.repeat(43)}`).expect(401);
    expect(errorCode(bogus)).toBe('INVALID_REFRESH_TOKEN');
    expect(refreshCookieFrom(bogus)).toBe('eventra_rt=');
  });
});

describe('logout and session revocation', () => {
  it('revokes the current session and clears the cookie', async () => {
    const session = await signUpAndLogin(h, 'logout@example.com');

    const res = await request(h.app)
      .post('/api/v1/auth/logout')
      .set(BROWSER_HEADERS)
      .set('Cookie', session.cookie)
      .expect(200);
    expect(refreshCookieFrom(res)).toBe('eventra_rt=');

    expect(errorCode(await refresh(session.cookie).expect(401))).toBe('SESSION_REVOKED');
    const me = await request(h.app).get('/api/v1/auth/me').set(bearer(session)).expect(401);
    expect(errorCode(me)).toBe('SESSION_REVOKED');
  });

  it('lists sessions, revokes another one and signs out everywhere', async () => {
    const laptop = await signUpAndLogin(h, 'multi@example.com');
    const phone = await login(h, 'multi@example.com');

    const list = await request(h.app).get('/api/v1/auth/sessions').set(bearer(laptop)).expect(200);
    const sessions = body(list).data as { id: string; current: boolean }[];
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toMatch(/TokenHash|eventra_rt/);

    const phoneId = sessions.find((s) => !s.current)!.id;
    await request(h.app).delete(`/api/v1/auth/sessions/${phoneId}`).set(bearer(laptop)).expect(200);
    await request(h.app).get('/api/v1/auth/me').set(bearer(phone)).expect(401);
    expect(errorCode(await refresh(phone.cookie).expect(401))).toBe('SESSION_REVOKED');

    await request(h.app).post('/api/v1/auth/logout-all').set(bearer(laptop)).expect(200);
    await request(h.app).get('/api/v1/auth/me').set(bearer(laptop)).expect(401);
  });

  it("cannot revoke another user's session", async () => {
    const alice = await signUpAndLogin(h, 'alice@example.com');
    const bob = await signUpAndLogin(h, 'bob@example.com');
    const bobSession = await SessionModel.findOne({ userId: bob.user.id }).lean();

    const res = await request(h.app)
      .delete(`/api/v1/auth/sessions/${bobSession!._id.toString()}`)
      .set(bearer(alice))
      .expect(404);
    expect(errorCode(res)).toBe('SESSION_NOT_FOUND');
    await request(h.app).get('/api/v1/auth/me').set(bearer(bob)).expect(200);
  });
});

describe('password reset', () => {
  it('resets the password with a single-use token and revokes every session', async () => {
    const session = await signUpAndLogin(h, 'reset@example.com');
    await request(h.app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'reset@example.com' })
      .expect(202);
    const token = tokenFromEmail(h.mail, 'reset@example.com', 'password_reset');

    await request(h.app)
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'brand-New-pass-42', confirmPassword: 'brand-New-pass-42' })
      .expect(200);

    await request(h.app).get('/api/v1/auth/me').set(bearer(session)).expect(401);
    await request(h.app)
      .post('/api/v1/auth/login')
      .send({ email: 'reset@example.com', password: DEFAULT_PASSWORD })
      .expect(401);
    await login(h, 'reset@example.com', 'brand-New-pass-42');
    expect(h.mail.lastTo('reset@example.com')!.category).toBe('security_notice');

    const reused = await request(h.app)
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'another-Pass-77', confirmPassword: 'another-Pass-77' })
      .expect(400);
    expect(errorCode(reused)).toBe('INVALID_TOKEN');
  });

  it('does not reveal whether an email is registered', async () => {
    await registerVerifiedUser(h, { email: 'exists@example.com' });

    const known = await request(h.app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'exists@example.com' })
      .expect(202);
    const unknown = await request(h.app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'missing@example.com' })
      .expect(202);

    expect(body(known).message).toBe(body(unknown).message);
    expect(h.mail.lastTo('missing@example.com')).toBeUndefined();
  });

  it('rejects an expired reset token', async () => {
    await registerVerifiedUser(h, { email: 'late@example.com' });
    await request(h.app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'late@example.com' })
      .expect(202);
    const token = tokenFromEmail(h.mail, 'late@example.com', 'password_reset');
    await VerificationTokenModel.updateMany(
      { purpose: 'password_reset' },
      { $set: { expiresAt: new Date(Date.now() - 1) } },
    );

    const res = await request(h.app)
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'brand-New-pass-42', confirmPassword: 'brand-New-pass-42' })
      .expect(400);
    expect(errorCode(res)).toBe('TOKEN_EXPIRED');
  });
});

describe('Google login', () => {
  const identity = (
    email: string,
    overrides: Partial<{ subject: string; emailVerified: boolean }> = {},
  ) => ({
    subject: overrides.subject ?? `google-${email}`,
    email,
    emailVerified: overrides.emailVerified ?? true,
    name: 'Google User',
  });

  it('creates a verified, password-less account for a new Google user', async () => {
    const credential = h.google.issue(identity('new.google@example.com'));

    const res = await request(h.app).post('/api/v1/auth/google').send({ credential }).expect(200);

    expect(sessionData(res).user).toMatchObject({
      email: 'new.google@example.com',
      emailVerified: true,
      hasPassword: false,
      googleLinked: true,
    });
    expect(refreshCookieFrom(res)).toBeDefined();
    expect(await SessionModel.countDocuments({ authMethod: 'google' })).toBe(1);
  });

  it('links Google to an existing verified account instead of creating a duplicate', async () => {
    const existing = await signUpAndLogin(h, 'linked@example.com');
    const credential = h.google.issue(identity('linked@example.com'));

    const res = await request(h.app).post('/api/v1/auth/google').send({ credential }).expect(200);

    expect(sessionData(res).user.id).toBe(existing.user.id);
    expect(sessionData(res).user).toMatchObject({ googleLinked: true, hasPassword: true });
    expect(await UserModel.countDocuments({ email: 'linked@example.com' })).toBe(1);
  });

  it('neutralizes an unverified pre-registration of the same email (takeover defence)', async () => {
    await registerUser(h, { email: 'victim@example.com', password: 'attacker-Knows-123' });
    const credential = h.google.issue(identity('victim@example.com'));

    const res = await request(h.app).post('/api/v1/auth/google').send({ credential }).expect(200);

    expect(sessionData(res).user).toMatchObject({ emailVerified: true, hasPassword: false });
    await request(h.app)
      .post('/api/v1/auth/login')
      .send({ email: 'victim@example.com', password: 'attacker-Knows-123' })
      .expect(401);
    expect(
      await AuditLogModel.countDocuments({ action: 'auth.google_linked_credentials_reset' }),
    ).toBe(1);
  });

  it('rejects unverified Google emails, invalid tokens and mismatched Google accounts', async () => {
    const unverified = h.google.issue(identity('unverified@example.com', { emailVerified: false }));
    expect(
      errorCode(
        await request(h.app)
          .post('/api/v1/auth/google')
          .send({ credential: unverified })
          .expect(403),
      ),
    ).toBe('GOOGLE_EMAIL_NOT_VERIFIED');

    expect(
      errorCode(
        await request(h.app)
          .post('/api/v1/auth/google')
          .send({ credential: 'forged.'.repeat(30) })
          .expect(401),
      ),
    ).toBe('INVALID_GOOGLE_TOKEN');

    await request(h.app)
      .post('/api/v1/auth/google')
      .send({ credential: h.google.issue(identity('owner@example.com', { subject: 'sub-1' })) })
      .expect(200);
    const other = h.google.issue(identity('owner@example.com', { subject: 'sub-2' }));
    expect(
      errorCode(
        await request(h.app).post('/api/v1/auth/google').send({ credential: other }).expect(409),
      ),
    ).toBe('GOOGLE_ACCOUNT_MISMATCH');
  });
});
