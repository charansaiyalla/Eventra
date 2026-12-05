import type { AuthSessionResponse, AuthUser } from '@eventra/shared';

export function testUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'u1',
    name: 'Asha Verma',
    email: 'asha@example.com',
    emailVerified: true,
    status: 'active',
    platformRole: 'user',
    hasPassword: true,
    googleLinked: false,
    avatarUrl: null,
    phone: null,
    city: null,
    countryCode: null,
    bio: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

export function testSession(
  accessToken = 'access-1',
  user: Partial<AuthUser> = {},
): AuthSessionResponse {
  return { accessToken, expiresIn: 900, user: testUser(user) };
}
