import type { Permission } from '../constants/permissions.js';

export type OrganizationStatus = 'active' | 'suspended';
export type VerificationStatus = 'unverified' | 'pending' | 'verified' | 'rejected';
export type OrganizationVisibility = 'public' | 'private';

export interface OrganizationAddress {
  line1: string | null;
  line2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  countryCode: string | null;
}

export interface SocialLinks {
  instagram: string | null;
  x: string | null;
  facebook: string | null;
  linkedin: string | null;
  youtube: string | null;
}

export interface OrganizationSettings {
  visibility: OrganizationVisibility;
  timezone: string;
  currency: string;
  notifications: {
    teamChanges: boolean;
    bookingAlerts: boolean;
    weeklySummary: boolean;
  };
}

export interface OrganizationVerification {
  status: VerificationStatus;
  submittedAt: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  legalName: string | null;
  registrationNumber: string | null;
}

/** The caller's own membership in the organization (drives which actions the UI shows). */
export interface MembershipContext {
  membershipId: string;
  role: { id: string; key: string | null; name: string };
  permissions: Permission[];
  isOwner: boolean;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logoUrl: string | null;
  coverImageUrl: string | null;
  contactEmail: string;
  contactPhone: string | null;
  website: string | null;
  address: OrganizationAddress;
  socialLinks: SocialLinks;
  status: OrganizationStatus;
  verification: OrganizationVerification;
  settings: OrganizationSettings;
  createdAt: string;
  updatedAt: string;
  membership: MembershipContext;
}

/** One entry of "my organizations" (organization switcher). */
export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  status: OrganizationStatus;
  verificationStatus: VerificationStatus;
  membershipStatus: 'active' | 'suspended';
  role: { id: string; key: string | null; name: string };
}

/** What anyone may see when an organization's profile is public. */
export interface PublicOrganization {
  name: string;
  slug: string;
  description: string | null;
  logoUrl: string | null;
  coverImageUrl: string | null;
  website: string | null;
  socialLinks: SocialLinks;
  city: string | null;
  countryCode: string | null;
  verified: boolean;
}
