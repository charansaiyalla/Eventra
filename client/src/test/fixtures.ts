import { ALL_PERMISSIONS, type Organization, type Permission } from '@eventra/shared';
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

export function testOrganization(
  permissions: Permission[],
  overrides: Partial<Organization> = {},
): Organization {
  return {
    id: 'o1',
    name: 'Midnight Sound',
    slug: 'midnight-sound',
    description: 'Late-night electronic events',
    logoUrl: null,
    coverImageUrl: null,
    contactEmail: 'hello@midnight.example',
    contactPhone: null,
    website: null,
    address: {
      line1: null,
      line2: null,
      city: 'Hyderabad',
      state: null,
      postalCode: null,
      countryCode: 'IN',
    },
    socialLinks: { instagram: null, x: null, facebook: null, linkedin: null, youtube: null },
    status: 'active',
    verification: {
      status: 'unverified',
      submittedAt: null,
      reviewedAt: null,
      rejectionReason: null,
      legalName: null,
      registrationNumber: null,
    },
    settings: {
      visibility: 'public',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      notifications: { teamChanges: true, bookingAlerts: true, weeklySummary: false },
    },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    membership: {
      membershipId: 'm1',
      role: {
        id: 'r1',
        key: permissions.length === ALL_PERMISSIONS.length ? 'owner' : 'checkin_staff',
        name: 'Role',
      },
      permissions,
      isOwner: permissions.length === ALL_PERMISSIONS.length,
    },
    ...overrides,
  };
}
