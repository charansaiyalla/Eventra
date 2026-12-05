import type {
  MembershipContext,
  Organization as OrganizationDto,
  OrganizationSummary,
  Permission,
  PublicOrganization,
} from '@eventra/shared';
import type { Types } from 'mongoose';

import { buildImageUrl } from '../../infrastructure/media/cloudinary.js';

import type { Organization } from './organization.model.js';

type OrgDoc = Organization & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };

const logo = (cloudName: string | undefined, doc: OrgDoc) =>
  buildImageUrl(cloudName, doc.logo, 'c_fill,w_256,h_256,f_auto,q_auto');

const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);

function socialLinksOf(doc: OrgDoc) {
  return {
    instagram: doc.socialLinks?.instagram ?? null,
    x: doc.socialLinks?.x ?? null,
    facebook: doc.socialLinks?.facebook ?? null,
    linkedin: doc.socialLinks?.linkedin ?? null,
    youtube: doc.socialLinks?.youtube ?? null,
  };
}

export function toMembershipContext(input: {
  membershipId: string;
  roleId: string;
  roleKey: string | null;
  roleName: string;
  permissions: Iterable<Permission>;
  isOwner: boolean;
}): MembershipContext {
  return {
    membershipId: input.membershipId,
    role: { id: input.roleId, key: input.roleKey, name: input.roleName },
    permissions: [...input.permissions].sort(),
    isOwner: input.isOwner,
  };
}

/** Full organization for its members (allow-listed fields). */
export function toOrganization(
  doc: OrgDoc,
  membership: MembershipContext,
  cloudName?: string,
): OrganizationDto {
  return {
    id: doc._id.toString(),
    name: doc.name,
    slug: doc.slug,
    description: doc.description ?? null,
    logoUrl: logo(cloudName, doc),
    coverImageUrl: buildImageUrl(cloudName, doc.coverImage, 'c_fill,w_1600,h_600,f_auto,q_auto'),
    contactEmail: doc.contactEmail,
    contactPhone: doc.contactPhone ?? null,
    website: doc.website ?? null,
    address: {
      line1: doc.address?.line1 ?? null,
      line2: doc.address?.line2 ?? null,
      city: doc.address?.city ?? null,
      state: doc.address?.state ?? null,
      postalCode: doc.address?.postalCode ?? null,
      countryCode: doc.address?.countryCode ?? null,
    },
    socialLinks: socialLinksOf(doc),
    status: doc.status,
    verification: {
      status: doc.verification?.status ?? 'unverified',
      submittedAt: iso(doc.verification?.submittedAt),
      reviewedAt: iso(doc.verification?.reviewedAt),
      rejectionReason: doc.verification?.rejectionReason ?? null,
      legalName: doc.verification?.legalName ?? null,
      registrationNumber: doc.verification?.registrationNumber ?? null,
    },
    settings: {
      visibility: doc.settings?.visibility ?? 'public',
      timezone: doc.settings?.timezone ?? 'Asia/Kolkata',
      currency: doc.settings?.currency ?? 'INR',
      notifications: {
        teamChanges: doc.settings?.notifications?.teamChanges ?? true,
        bookingAlerts: doc.settings?.notifications?.bookingAlerts ?? true,
        weeklySummary: doc.settings?.notifications?.weeklySummary ?? false,
      },
    },
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    membership,
  };
}

export function toOrganizationSummary(
  doc: OrgDoc,
  membership: {
    status: 'active' | 'suspended';
    role: { id: string; key: string | null; name: string };
  },
  cloudName?: string,
): OrganizationSummary {
  return {
    id: doc._id.toString(),
    name: doc.name,
    slug: doc.slug,
    logoUrl: logo(cloudName, doc),
    status: doc.status,
    verificationStatus: doc.verification?.status ?? 'unverified',
    membershipStatus: membership.status,
    role: membership.role,
  };
}

/** The public profile: no contact details, address lines, settings or verification documents. */
export function toPublicOrganization(doc: OrgDoc, cloudName?: string): PublicOrganization {
  return {
    name: doc.name,
    slug: doc.slug,
    description: doc.description ?? null,
    logoUrl: logo(cloudName, doc),
    coverImageUrl: buildImageUrl(cloudName, doc.coverImage, 'c_fill,w_1600,h_600,f_auto,q_auto'),
    website: doc.website ?? null,
    socialLinks: socialLinksOf(doc),
    city: doc.address?.city ?? null,
    countryCode: doc.address?.countryCode ?? null,
    verified: doc.verification?.status === 'verified',
  };
}
