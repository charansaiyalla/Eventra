import {
  ALL_PERMISSIONS,
  type Organization,
  type OrganizerEvent,
  type Permission,
} from '@eventra/shared';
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

export function testEvent(overrides: Partial<OrganizerEvent> = {}): OrganizerEvent {
  return {
    id: 'e1',
    organizationId: 'o1',
    title: 'Midnight Jazz',
    slug: 'midnight-jazz',
    summary: 'Live jazz',
    description: 'Three sets of live jazz with guests and a late bar.',
    category: { id: 'c1', name: 'Music', slug: 'music', isActive: true },
    subcategory: null,
    tags: ['jazz'],
    startsAt: '2026-12-24T14:30:00.000Z',
    endsAt: '2026-12-24T17:30:00.000Z',
    timezone: 'Asia/Kolkata',
    salesStartAt: null,
    salesEndAt: null,
    location: {
      type: 'offline',
      venueId: null,
      venueName: 'Lamakaan',
      addressLine: null,
      area: null,
      city: 'Hyderabad',
      cityKey: 'hyderabad',
      stateCode: 'TG',
      state: 'Telangana',
      countryCode: 'IN',
      postalCode: null,
      formattedAddress: 'Lamakaan, Hyderabad, Telangana, India',
      coordinates: null,
      onlinePlatform: null,
    },
    coverImage: null,
    gallery: [],
    policies: {
      ageLimit: 18,
      refundPolicyText: null,
      additionalInfo: null,
      refundRules: { allowCancellation: false, requiresApproval: true, tiers: [] },
    },
    visibility: 'public',
    status: 'draft',
    isFeatured: false,
    pricing: { currency: 'INR', minPrice: null, maxPrice: null, available: false },
    publishedAt: null,
    cancellation: null,
    archivedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    version: 3,
    ...overrides,
  };
}
