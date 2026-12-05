import type {
  AvatarUploadSignature,
  Organization as OrganizationDto,
  OrganizationSummary,
  PublicOrganization,
} from '@eventra/shared';
import mongoose from 'mongoose';

import type { AppConfig } from '../../config/app.config.js';
import { runInTransaction } from '../../infrastructure/database/transaction.js';
import { mediaFolder, type MediaService } from '../../infrastructure/media/cloudinary.js';
import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';

import { MembershipModel } from './membership.model.js';
import {
  OrganizationModel,
  VERIFICATION_TRANSITIONS,
  type VerificationStatus,
} from './organization.model.js';
import {
  toMembershipContext,
  toOrganization,
  toOrganizationSummary,
  toPublicOrganization,
} from './organization.serializer.js';
import type {
  CreateOrganizationInput,
  ReviewVerificationInput,
  SubmitVerificationInput,
  UpdateOrganizationInput,
  UpdateSettingsInput,
} from './organizations.schemas.js';
import { RoleModel, getSystemRoleId } from './role.model.js';
import { nextAvailableSlug, slugify } from './slug.js';

/** Abuse guard: organizations a single user may own. */
export const MAX_OWNED_ORGANIZATIONS = 10;

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function isDuplicateKey(err: unknown, index?: string): boolean {
  return (
    err instanceof mongoose.mongo.MongoServerError &&
    err.code === 11000 &&
    (!index || String(err.message).includes(index))
  );
}

const invalidTransition = (from: VerificationStatus, to: VerificationStatus) =>
  new AppError({
    statusCode: 409,
    code: 'INVALID_STATUS_TRANSITION',
    message: `Verification can't move from "${from}" to "${to}"`,
  });

/** Flattens nested partial updates into dot paths, so unspecified fields stay untouched. */
function toSetPaths(
  prefix: string,
  value: Record<string, unknown>,
  out: Record<string, unknown> = {},
) {
  for (const [key, nested] of Object.entries(value)) {
    if (nested === undefined) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      toSetPaths(path, nested as Record<string, unknown>, out);
    } else {
      out[path] = nested;
    }
  }
  return out;
}

export class OrganizationsService {
  constructor(
    private readonly config: AppConfig,
    private readonly media: MediaService,
    private readonly audit: AuditService,
  ) {}

  private get cloudName() {
    return this.config.media.cloudinary?.cloudName;
  }

  private async load(organizationId: string) {
    const doc = await OrganizationModel.findById(organizationId).lean();
    if (!doc)
      throw new AppError({
        statusCode: 404,
        code: 'ORGANIZATION_NOT_FOUND',
        message: 'Organization not found',
      });
    return doc;
  }

  private async reserveSlug(name: string): Promise<string> {
    const base = slugify(name);
    const taken = await OrganizationModel.find({
      slug: { $regex: `^${escapeRegex(base)}(-\\d+)?$` },
    })
      .select('slug')
      .lean();
    return nextAvailableSlug(
      base,
      taken.map((doc) => doc.slug),
    );
  }

  /**
   * Creates the organization and the creator's owner membership atomically.
   * New organizations start `unverified`: creating one proves nothing.
   */
  async create(
    userId: string,
    input: CreateOrganizationInput,
    context: RequestContext,
  ): Promise<OrganizationDto> {
    const owned = await MembershipModel.find({ userId, isOwner: true, status: { $ne: 'removed' } })
      .select('organizationId')
      .lean();
    if (owned.length >= MAX_OWNED_ORGANIZATIONS) {
      throw new AppError({
        statusCode: 409,
        code: 'ORGANIZATION_LIMIT_REACHED',
        message: `You can own up to ${MAX_OWNED_ORGANIZATIONS} organizations`,
      });
    }
    // Duplicate submissions (double clicks, retries) of the same name by the same owner.
    const nameTaken = await OrganizationModel.exists({
      _id: { $in: owned.map((m) => m.organizationId) },
      name: { $regex: `^${escapeRegex(input.name)}$`, $options: 'i' },
    });
    if (nameTaken) {
      throw new AppError({
        statusCode: 409,
        code: 'ORGANIZATION_EXISTS',
        message: 'You already have an organization with this name',
      });
    }

    const ownerRoleId = await getSystemRoleId('owner');
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const slug = await this.reserveSlug(input.name);
      try {
        const organizationId = await runInTransaction(async (session) => {
          const [organization] = await OrganizationModel.create(
            [{ ...input, slug, createdBy: userId }],
            { session },
          );
          await MembershipModel.create(
            [
              {
                organizationId: organization!._id,
                userId,
                roleId: ownerRoleId,
                status: 'active',
                isOwner: true,
                joinedAt: new Date(),
              },
            ],
            { session },
          );
          await this.audit.record(
            {
              action: 'organization.created',
              actorUserId: userId,
              organizationId: organization!._id.toString(),
              metadata: { slug },
              context,
            },
            session,
          );
          return organization!._id.toString();
        });
        return this.getForMember(organizationId, userId);
      } catch (err) {
        // Two creations raced for the same slug: pick the next one.
        if (isDuplicateKey(err, 'slug_unique') && attempt < 2) continue;
        throw err;
      }
    }
    throw new AppError({ statusCode: 409, code: 'SLUG_UNAVAILABLE', message: 'Please try again' });
  }

  /** All organizations the user belongs to (active or suspended membership), for the switcher. */
  async listForUser(userId: string): Promise<OrganizationSummary[]> {
    const memberships = await MembershipModel.find({
      userId,
      status: { $in: ['active', 'suspended'] },
    }).lean();
    if (memberships.length === 0) return [];
    const [organizations, roles] = await Promise.all([
      OrganizationModel.find({ _id: { $in: memberships.map((m) => m.organizationId) } }).lean(),
      RoleModel.find({ _id: { $in: memberships.map((m) => m.roleId) } })
        .select('key name')
        .lean(),
    ]);
    const byId = new Map(organizations.map((o) => [o._id.toString(), o]));
    const roleById = new Map(roles.map((r) => [r._id.toString(), r]));

    return memberships
      .flatMap((m) => {
        const org = byId.get(m.organizationId.toString());
        const role = roleById.get(m.roleId.toString());
        if (!org || !role) return [];
        return [
          toOrganizationSummary(
            org,
            {
              status: m.status as 'active' | 'suspended',
              role: { id: role._id.toString(), key: role.key ?? null, name: role.name },
            },
            this.cloudName,
          ),
        ];
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Organization plus the caller's membership context (role + permissions). */
  async getForMember(organizationId: string, userId: string): Promise<OrganizationDto> {
    const [doc, membership] = await Promise.all([
      this.load(organizationId),
      MembershipModel.findOne({ organizationId, userId, status: 'active' }).lean(),
    ]);
    if (!membership)
      throw new AppError({
        statusCode: 404,
        code: 'ORGANIZATION_NOT_FOUND',
        message: 'Organization not found',
      });
    const role = await RoleModel.findById(membership.roleId).lean();
    if (!role)
      throw new AppError({ statusCode: 403, code: 'FORBIDDEN', message: "You don't have access" });
    return toOrganization(
      doc,
      toMembershipContext({
        membershipId: membership._id.toString(),
        roleId: role._id.toString(),
        roleKey: role.key ?? null,
        roleName: role.name,
        permissions: role.permissions,
        isOwner: membership.isOwner,
      }),
      this.cloudName,
    );
  }

  async get(ctx: OrganizationContext, userId: string): Promise<OrganizationDto> {
    return this.getForMember(ctx.organizationId, userId);
  }

  async update(
    ctx: OrganizationContext,
    userId: string,
    input: UpdateOrganizationInput,
    context: RequestContext,
  ): Promise<OrganizationDto> {
    const set = toSetPaths('', input);
    if (Object.keys(set).length > 0) {
      await OrganizationModel.updateOne({ _id: ctx.organizationId }, { $set: set });
      await this.audit.record({
        action: 'organization.updated',
        actorUserId: userId,
        organizationId: ctx.organizationId,
        metadata: { fields: Object.keys(set) },
        context,
      });
    }
    return this.getForMember(ctx.organizationId, userId);
  }

  async updateSettings(
    ctx: OrganizationContext,
    userId: string,
    input: UpdateSettingsInput,
    context: RequestContext,
  ): Promise<OrganizationDto> {
    const set = toSetPaths('settings', input);
    if (Object.keys(set).length > 0) {
      await OrganizationModel.updateOne({ _id: ctx.organizationId }, { $set: set });
      await this.audit.record({
        action: 'organization.settings_updated',
        actorUserId: userId,
        organizationId: ctx.organizationId,
        metadata: { fields: Object.keys(set) },
        context,
      });
    }
    return this.getForMember(ctx.organizationId, userId);
  }

  imageUploadSignature(ctx: OrganizationContext): AvatarUploadSignature {
    return this.media.createUploadSignature(mediaFolder('organizations', ctx.organizationId));
  }

  async setImage(
    ctx: OrganizationContext,
    userId: string,
    kind: 'logo' | 'coverImage',
    image: { publicId: string; version?: number } | null,
    context: RequestContext,
  ): Promise<OrganizationDto> {
    if (image)
      this.media.assertOwnedImage(mediaFolder('organizations', ctx.organizationId), image.publicId);
    await OrganizationModel.updateOne(
      { _id: ctx.organizationId },
      {
        $set: {
          [kind]: image
            ? { provider: 'cloudinary', publicId: image.publicId, version: image.version ?? null }
            : null,
        },
      },
    );
    await this.audit.record({
      action: image ? 'organization.image_updated' : 'organization.image_removed',
      actorUserId: userId,
      organizationId: ctx.organizationId,
      metadata: { kind },
      context,
    });
    return this.getForMember(ctx.organizationId, userId);
  }

  // --- Verification ----------------------------------------------------------------

  /** unverified|rejected -> pending, recording the submitted details. */
  async submitVerification(
    ctx: OrganizationContext,
    userId: string,
    input: SubmitVerificationInput,
    context: RequestContext,
  ): Promise<OrganizationDto> {
    const doc = await this.load(ctx.organizationId);
    const from = doc.verification?.status ?? 'unverified';
    if (!VERIFICATION_TRANSITIONS[from].includes('pending'))
      throw invalidTransition(from, 'pending');

    // Conditional on the current state: concurrent submissions can't both apply.
    const result = await OrganizationModel.updateOne(
      { _id: ctx.organizationId, 'verification.status': from },
      {
        $set: {
          'verification.status': 'pending',
          'verification.legalName': input.legalName,
          'verification.registrationNumber': input.registrationNumber ?? null,
          'verification.note': input.note ?? null,
          'verification.submittedAt': new Date(),
          'verification.submittedBy': userId,
          'verification.reviewedAt': null,
          'verification.reviewedBy': null,
          'verification.rejectionReason': null,
        },
      },
    );
    if (result.modifiedCount !== 1) throw invalidTransition(from, 'pending');
    await this.audit.record({
      action: 'organization.verification_submitted',
      actorUserId: userId,
      organizationId: ctx.organizationId,
      metadata: { resubmission: from === 'rejected' },
      context,
    });
    return this.getForMember(ctx.organizationId, userId);
  }

  /** Platform administrators only (enforced by the route). pending -> verified|rejected. */
  async reviewVerification(
    organizationId: string,
    reviewerId: string,
    input: ReviewVerificationInput,
    context: RequestContext,
  ): Promise<{ status: VerificationStatus }> {
    const doc = await this.load(organizationId);
    const from = doc.verification?.status ?? 'unverified';
    const to: VerificationStatus = input.decision === 'approve' ? 'verified' : 'rejected';
    if (!VERIFICATION_TRANSITIONS[from].includes(to)) throw invalidTransition(from, to);

    const result = await OrganizationModel.updateOne(
      { _id: organizationId, 'verification.status': from },
      {
        $set: {
          'verification.status': to,
          'verification.reviewedAt': new Date(),
          'verification.reviewedBy': reviewerId,
          'verification.rejectionReason': to === 'rejected' ? (input.reason ?? null) : null,
        },
      },
    );
    if (result.modifiedCount !== 1) throw invalidTransition(from, to);
    await this.audit.record({
      action: 'organization.verification_reviewed',
      actorUserId: reviewerId,
      organizationId,
      metadata: { decision: to },
      context,
    });
    return { status: to };
  }

  /** Platform administrators only: suspend or reactivate an organization. */
  async setStatus(
    organizationId: string,
    adminId: string,
    status: 'active' | 'suspended',
    context: RequestContext,
  ): Promise<{ status: 'active' | 'suspended' }> {
    await this.load(organizationId);
    await OrganizationModel.updateOne({ _id: organizationId }, { $set: { status } });
    await this.audit.record({
      action: status === 'suspended' ? 'organization.suspended' : 'organization.reactivated',
      actorUserId: adminId,
      organizationId,
      context,
    });
    return { status };
  }

  /** Public profile; hidden (404) when private or suspended. */
  async publicProfile(slug: string): Promise<PublicOrganization> {
    const doc = await OrganizationModel.findOne({
      slug,
      status: 'active',
      'settings.visibility': 'public',
    }).lean();
    if (!doc)
      throw new AppError({
        statusCode: 404,
        code: 'ORGANIZATION_NOT_FOUND',
        message: 'Organization not found',
      });
    return toPublicOrganization(doc, this.cloudName);
  }

  /** Deletion blocker for AccountService: owners must transfer ownership first. */
  ownershipBlocker = async (userId: string): Promise<string | null> => {
    const owned = await MembershipModel.find({ userId, isOwner: true, status: 'active' })
      .select('organizationId')
      .lean();
    if (owned.length === 0) return null;
    const names = await OrganizationModel.find({ _id: { $in: owned.map((m) => m.organizationId) } })
      .select('name')
      .lean();
    return `Transfer ownership of ${names.map((n) => n.name).join(', ')} before deleting your account`;
  };
}
