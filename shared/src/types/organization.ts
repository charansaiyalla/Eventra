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

export type MembershipStatus = 'invited' | 'active' | 'suspended' | 'removed';

export interface RoleSummary {
  id: string;
  key: string | null;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: Permission[];
  /** Members (active or suspended) holding this role. */
  memberCount: number;
  /** Whether the caller may assign this role / edit it (UI hint; the API enforces). */
  assignable: boolean;
  editable: boolean;
}

export interface TeamMember {
  membershipId: string;
  user: { id: string; name: string; email: string; avatarUrl: string | null };
  role: { id: string; key: string | null; name: string };
  status: MembershipStatus;
  isOwner: boolean;
  isSelf: boolean;
  joinedAt: string | null;
  suspendedAt: string | null;
  /** Whether the caller may change this member (UI hint; the API enforces). */
  manageable: boolean;
}

export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export interface InvitationSummary {
  id: string;
  email: string;
  role: { id: string; name: string };
  status: InvitationStatus;
  invitedBy: { id: string; name: string } | null;
  expiresAt: string;
  lastSentAt: string;
  sendCount: number;
  createdAt: string;
}

/** What the invitation link page may show before the invitee signs in. */
export interface InvitationPreview {
  organization: { name: string; logoUrl: string | null };
  role: { name: string };
  inviterName: string | null;
  /** Masked, e.g. "as***@example.com". */
  emailHint: string;
  status: InvitationStatus;
  expiresAt: string;
}
