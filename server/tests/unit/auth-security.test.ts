import { describe, expect, it } from 'vitest';

import { escapeHtml } from '../../src/infrastructure/email/templates/layout.js';
import { verifyEmailTemplate } from '../../src/infrastructure/email/templates/auth-emails.js';
import { AccessTokenService } from '../../src/modules/auth/security/access-token.js';
import {
  hashPassword,
  passwordSchema,
  verifyPassword,
} from '../../src/modules/auth/security/password.js';
import { generateOpaqueToken, hashToken } from '../../src/modules/auth/security/tokens.js';
import { maskIp, summarizeUserAgent } from '../../src/utils/request-context.js';
import { buildTestConfig } from '../helpers/test-app.js';

describe('password hashing', () => {
  it('uses Argon2id with the configured cost and verifies correctly', async () => {
    const hash = await hashPassword('correct-Horse-9');

    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(hash, 'correct-Horse-9')).toBe(true);
    expect(await verifyPassword(hash, 'correct-Horse-8')).toBe(false);
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
    expect(await hashPassword('correct-Horse-9')).not.toBe(hash); // salted
  });

  it('enforces the shared password policy', () => {
    expect(passwordSchema.safeParse('short1').success).toBe(false);
    expect(passwordSchema.safeParse('onlyletterslong').success).toBe(false);
    expect(passwordSchema.safeParse('1234567890123').success).toBe(false);
    expect(passwordSchema.safeParse('longenough1').success).toBe(true);
  });
});

describe('opaque tokens', () => {
  it('are 256-bit URL-safe values whose keyed hash depends on purpose and secret', () => {
    const token = generateOpaqueToken();

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateOpaqueToken()).not.toBe(token);
    expect(hashToken('k1', 'refresh', token)).toBe(hashToken('k1', 'refresh', token));
    expect(hashToken('k1', 'refresh', token)).not.toBe(hashToken('k1', 'reset', token));
    expect(hashToken('k1', 'refresh', token)).not.toBe(hashToken('k2', 'refresh', token));
  });
});

describe('access tokens', () => {
  const config = buildTestConfig().auth;
  const tokens = new AccessTokenService(config);

  it('round-trips user and session identifiers', async () => {
    const token = await tokens.sign({ userId: 'u1', sessionId: 's1' });
    expect(await tokens.verify(token)).toEqual({ userId: 'u1', sessionId: 's1' });
  });

  it('rejects tokens signed with another key or for another audience', async () => {
    const foreignKey = new AccessTokenService({ ...config, accessTokenSecret: 'x'.repeat(48) });
    const foreignAudience = new AccessTokenService({ ...config, audience: 'someone-else' });

    await expect(
      tokens.verify(await foreignKey.sign({ userId: 'u', sessionId: 's' })),
    ).rejects.toMatchObject({ code: 'INVALID_ACCESS_TOKEN' });
    await expect(
      tokens.verify(await foreignAudience.sign({ userId: 'u', sessionId: 's' })),
    ).rejects.toMatchObject({ code: 'INVALID_ACCESS_TOKEN' });
    await expect(tokens.verify('not.a.jwt')).rejects.toMatchObject({
      code: 'INVALID_ACCESS_TOKEN',
    });
  });

  it('rejects unsigned ("alg: none") tokens', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        sub: 'u',
        sid: 's',
        typ: 'access',
        iss: config.issuer,
        aud: config.audience,
        iat: 1,
        exp: 9_999_999_999,
      }),
    ).toString('base64url');

    await expect(tokens.verify(`${header}.${payload}.`)).rejects.toMatchObject({
      code: 'INVALID_ACCESS_TOKEN',
    });
  });
});

describe('session metadata', () => {
  it('masks IP addresses before storage', () => {
    expect(maskIp('203.0.113.77')).toBe('203.0.113.x');
    expect(maskIp('::ffff:198.51.100.9')).toBe('198.51.100.x');
    expect(maskIp('2001:db8:85a3:8d3:1319:8a2e:370:7348')).toBe('2001:db8:85a3::/48');
    expect(maskIp('2001:db8::1')).toBe('2001:db8:0::/48');
    expect(maskIp('::1')).toBe('::1');
    expect(maskIp('not-an-ip')).toBeNull();
    expect(maskIp(undefined)).toBeNull();
  });

  it('summarizes user agents', () => {
    expect(
      summarizeUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
      ),
    ).toEqual({ browser: 'Chrome', os: 'Windows', type: 'desktop' });
    expect(
      summarizeUserAgent(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
      ),
    ).toEqual({ browser: 'Safari', os: 'iOS', type: 'mobile' });
    expect(summarizeUserAgent(undefined)).toEqual({
      browser: 'Unknown browser',
      os: 'Unknown OS',
      type: 'unknown',
    });
  });
});

describe('email templates', () => {
  it('escapes user-provided values in HTML and provides a text version', () => {
    const email = verifyEmailTemplate({
      name: '<img src=x onerror=alert(1)>',
      url: 'http://localhost:5173/verify-email#token=abc',
      expiresInHours: 24,
    });

    expect(email.html).not.toContain('<img src=x');
    expect(email.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(email.text).toContain('http://localhost:5173/verify-email#token=abc');
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;');
  });
});
