import type {
  AdminAuditEntry,
  AdminDashboard,
  AdminOrganizationDetail,
  AdminOrganizationRow,
  AdminUserDetail,
  AdminUserRow,
  OrganizationVerificationDecision,
  OversightBooking,
  OversightCheckin,
  OversightPayment,
  OversightRefund,
  OversightTicket,
  PaginatedResult,
  ReconciliationExceptions,
} from '@eventra/shared';
import { Types } from 'mongoose';

import { runInTransaction } from '../../infrastructure/database/transaction.js';
import { AppError } from '../../utils/app-error.js';
import { escapeRegex, paginationMeta, toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AnalyticsService } from '../analytics/analytics.service.js';
import { AuditLogModel } from '../audit/audit-log.model.js';
import type { AuditService } from '../audit/audit.service.js';
import type { SessionService } from '../auth/session.service.js';
import { SessionModel } from '../auth/session.model.js';
import { BookingModel } from '../bookings/booking.model.js';
import { CheckinLogModel } from '../checkin/checkin-log.model.js';
import { IssuedTicketModel } from '../digital-tickets/issued-ticket.model.js';
import { EventModel } from '../events/event.model.js';
import { MembershipModel } from '../organizations/membership.model.js';
import { OrganizationModel } from '../organizations/organization.model.js';
import type { OrganizationsService } from '../organizations/organizations.service.js';
import { RoleModel } from '../organizations/role.model.js';
import { OutboxMessageModel } from '../outbox/outbox.service.js';
import { PaymentModel } from '../payments/payment.model.js';
import { RefundModel } from '../refunds/refund.model.js';
import { ReviewModel } from '../reviews/review.model.js';
import { UserModel } from '../users/user.model.js';

import { auditDtos, EventReportModel } from './event-moderation.js';
import { PlanModel, SubscriptionModel, type PlansService } from './plans.js';

const userNotFound = () => AppError.notFound('User not found', 'USER_NOT_FOUND');
const orgNotFound = () => AppError.notFound('Organization not found', 'ORGANIZATION_NOT_FOUND');

type Page = { page: number; limit: number };

/** Projection that can never leak secrets (password hashes, tokens, Google ids). */
const SAFE_USER_FIELDS =
  'name email status platformRole emailVerifiedAt createdAt suspendedAt suspensionReason';

/**
 * Super-admin operations. Every mutation is audited. Platform-role changes and
 * suspensions protect the last active super admin, and an admin can never
 * suspend or demote themselves (no accidental lock-out).
 */
export class AdminService {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly organizations: OrganizationsService,
    private readonly plans: PlansService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  // --- Dashboard ---------------------------------------------------------------------------

  async dashboard(): Promise<AdminDashboard> {
    const [
      overview,
      pendingVerifications,
      pendingEventReviews,
      openEventReports,
      pendingReviews,
      payEx,
      failedOutbox,
    ] = await Promise.all([
      this.analytics.platformOverview(),
      OrganizationModel.countDocuments({ 'verification.status': 'pending' }),
      EventModel.countDocuments({ 'moderation.reviewStatus': 'pending' }),
      EventReportModel.countDocuments({ resolvedAt: null }),
      ReviewModel.countDocuments({ status: 'pending' }),
      PaymentModel.countDocuments({ needsReview: true }),
      OutboxMessageModel.countDocuments({ status: 'failed' }),
    ]);
    return {
      ...overview,
      queues: {
        pendingVerifications,
        pendingEventReviews,
        openEventReports,
        pendingReviewModeration: pendingReviews,
        paymentExceptions: payEx,
        failedOutboxMessages: failedOutbox,
      },
    };
  }

  // --- Users ---------------------------------------------------------------------------------

  private userRow(u: {
    _id: Types.ObjectId;
    name: string;
    email: string;
    status: AdminUserRow['status'];
    platformRole: AdminUserRow['platformRole'];
    emailVerifiedAt?: Date | null;
    createdAt?: Date;
  }): AdminUserRow {
    return {
      id: u._id.toString(),
      name: u.name,
      email: u.email,
      status: u.status,
      platformRole: u.platformRole,
      emailVerified: Boolean(u.emailVerifiedAt),
      createdAt: (u.createdAt ?? new Date(0)).toISOString(),
    };
  }

  async listUsers(
    query: Page & {
      q?: string | undefined;
      status?: string | undefined;
      role?: string | undefined;
    },
  ): Promise<PaginatedResult<AdminUserRow>> {
    const filter: Record<string, unknown> = {};
    if (query.q) {
      const rx = new RegExp(escapeRegex(query.q.trim()), 'i');
      filter.$or = [{ email: rx }, { name: rx }];
    }
    if (query.status) filter.status = query.status;
    if (query.role) filter.platformRole = query.role;
    const [docs, total] = await Promise.all([
      UserModel.find(filter)
        .select(SAFE_USER_FIELDS)
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      UserModel.countDocuments(filter),
    ]);
    return {
      items: docs.map((d) => this.userRow(d)),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }

  async userDetail(userId: string): Promise<AdminUserDetail> {
    const user = await UserModel.findById(toObjectId(userId, userNotFound))
      .select(SAFE_USER_FIELDS)
      .lean();
    if (!user) throw userNotFound();
    const [sessions, memberships, bookingsTotal, bookingsConfirmed, activity] = await Promise.all([
      SessionModel.countDocuments({
        userId: user._id,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      }),
      MembershipModel.find({ userId: user._id, status: { $ne: 'removed' } })
        .select('organizationId roleId isOwner status')
        .lean(),
      BookingModel.countDocuments({ userId: user._id }),
      BookingModel.countDocuments({ userId: user._id, confirmedAt: { $ne: null } }),
      AuditLogModel.find({
        $or: [{ actorUserId: user._id }, { targetType: 'user', targetId: userId }],
      })
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
    ]);
    const [orgs, roles] = await Promise.all([
      OrganizationModel.find({ _id: { $in: memberships.map((m) => m.organizationId) } })
        .select('name')
        .lean(),
      RoleModel.find({ _id: { $in: memberships.map((m) => m.roleId) } })
        .select('name')
        .lean(),
    ]);
    const orgName = new Map(orgs.map((o) => [o._id.toString(), o.name]));
    const roleName = new Map(roles.map((r) => [r._id.toString(), r.name]));
    const u = user;
    return {
      ...this.userRow(user),
      suspendedAt: u.suspendedAt?.toISOString() ?? null,
      suspensionReason: u.suspensionReason ?? null,
      activeSessions: sessions,
      memberships: memberships.map((m) => ({
        organizationId: m.organizationId.toString(),
        organizationName: orgName.get(m.organizationId.toString()) ?? '',
        role: roleName.get(m.roleId.toString()) ?? '',
        isOwner: m.isOwner,
        status: m.status,
      })),
      bookings: { total: bookingsTotal, confirmed: bookingsConfirmed },
      recentActivity: await auditDtos(activity),
    };
  }

  private async assertNotLastAdmin(target: {
    _id: Types.ObjectId;
    platformRole: string;
    status: string;
  }) {
    if (target.platformRole !== 'super_admin' || target.status !== 'active') return;
    const others = await UserModel.countDocuments({
      _id: { $ne: target._id },
      platformRole: 'super_admin',
      status: 'active',
    });
    if (others === 0) {
      throw AppError.conflict('This is the last active super admin', 'LAST_SUPER_ADMIN');
    }
  }

  /** Suspends a user: blocks every request (authenticate checks status) and ends all sessions. */
  async suspendUser(
    actorId: string,
    userId: string,
    reason: string,
    context: RequestContext,
  ): Promise<AdminUserDetail> {
    if (actorId === userId)
      throw AppError.badRequest("You can't suspend yourself", 'CANNOT_TARGET_SELF');
    const user = await UserModel.findById(toObjectId(userId, userNotFound))
      .select('status platformRole')
      .lean();
    if (!user) throw userNotFound();
    if (user.status !== 'active')
      throw AppError.conflict('Only active accounts can be suspended', 'USER_NOT_ACTIVE');
    await this.assertNotLastAdmin(user);
    let revoked = 0;
    await runInTransaction(async (session) => {
      const res = await UserModel.updateOne(
        { _id: user._id, status: 'active' },
        { $set: { status: 'suspended', suspendedAt: new Date(), suspensionReason: reason } },
        { session },
      );
      if (res.modifiedCount !== 1)
        throw AppError.conflict('The account changed meanwhile', 'USER_CHANGED');
      revoked = await this.sessions.revokeAll(user._id, 'user_revoked', { session });
      await this.audit.record(
        {
          action: 'admin.user_suspended',
          actorUserId: actorId,
          target: { type: 'user', id: userId },
          metadata: { reason, sessionsRevoked: revoked },
          context,
        },
        session,
      );
    });
    return this.userDetail(userId);
  }

  async reactivateUser(
    actorId: string,
    userId: string,
    reason: string,
    context: RequestContext,
  ): Promise<AdminUserDetail> {
    const res = await UserModel.updateOne(
      { _id: toObjectId(userId, userNotFound), status: 'suspended' },
      { $set: { status: 'active', suspendedAt: null, suspensionReason: null } },
    );
    if (res.matchedCount !== 1) {
      if (!(await UserModel.exists({ _id: userId }))) throw userNotFound();
      throw AppError.conflict('Only suspended accounts can be reactivated', 'USER_NOT_SUSPENDED');
    }
    await this.audit.record({
      action: 'admin.user_reactivated',
      actorUserId: actorId,
      target: { type: 'user', id: userId },
      metadata: { reason },
      context,
    });
    return this.userDetail(userId);
  }

  // --- Admin management ----------------------------------------------------------------------

  async listAdmins(): Promise<AdminUserRow[]> {
    const docs = await UserModel.find({ platformRole: 'super_admin' })
      .select(SAFE_USER_FIELDS)
      .sort({ createdAt: 1 })
      .lean();
    return docs.map((d) => this.userRow(d));
  }

  async setPlatformRole(
    actorId: string,
    userId: string,
    role: 'user' | 'super_admin',
    reason: string,
    context: RequestContext,
  ): Promise<AdminUserDetail> {
    if (actorId === userId)
      throw AppError.badRequest("You can't change your own platform role", 'CANNOT_TARGET_SELF');
    const user = await UserModel.findById(toObjectId(userId, userNotFound))
      .select('status platformRole emailVerifiedAt')
      .lean();
    if (!user) throw userNotFound();
    if (user.platformRole === role)
      throw AppError.conflict(`Already ${role.replace('_', ' ')}`, 'ROLE_UNCHANGED');
    if (role === 'super_admin' && (user.status !== 'active' || !user.emailVerifiedAt)) {
      throw AppError.conflict(
        'Only active, verified accounts can become super admins',
        'USER_NOT_ELIGIBLE',
      );
    }
    if (role === 'user') await this.assertNotLastAdmin(user);
    await runInTransaction(async (session) => {
      await UserModel.updateOne({ _id: user._id }, { $set: { platformRole: role } }, { session });
      // A demoted admin must sign in again so no session keeps elevated claims.
      if (role === 'user') await this.sessions.revokeAll(user._id, 'user_revoked', { session });
      await this.audit.record(
        {
          action:
            role === 'super_admin' ? 'admin.super_admin_granted' : 'admin.super_admin_revoked',
          actorUserId: actorId,
          target: { type: 'user', id: userId },
          metadata: { reason },
          context,
        },
        session,
      );
    });
    return this.userDetail(userId);
  }

  // --- Organizations -------------------------------------------------------------------------

  private async orgRows(
    docs: {
      _id: Types.ObjectId;
      name: string;
      slug: string;
      status: AdminOrganizationRow['status'];
      verification?: { status?: string | null; submittedAt?: Date | null } | null;
      createdAt?: Date;
    }[],
  ): Promise<AdminOrganizationRow[]> {
    const ids = docs.map((d) => d._id);
    const [members, events, subs] = await Promise.all([
      MembershipModel.aggregate<{ _id: Types.ObjectId; n: number }>([
        { $match: { organizationId: { $in: ids }, status: 'active' } },
        { $group: { _id: '$organizationId', n: { $sum: 1 } } },
      ]),
      EventModel.aggregate<{ _id: Types.ObjectId; n: number }>([
        { $match: { organizationId: { $in: ids } } },
        { $group: { _id: '$organizationId', n: { $sum: 1 } } },
      ]),
      SubscriptionModel.find({ organizationId: { $in: ids } }).lean(),
    ]);
    const plans = await PlanModel.find({
      $or: [{ _id: { $in: subs.map((s) => s.planId) } }, { isDefault: true }],
    }).lean();
    const planBy = new Map(plans.map((p) => [p._id.toString(), p]));
    const defaultPlan = plans.find((p) => p.isDefault);
    const subBy = new Map(subs.map((s) => [s.organizationId.toString(), s]));
    const count = (rows: { _id: Types.ObjectId; n: number }[], id: Types.ObjectId) =>
      rows.find((r) => r._id.equals(id))?.n ?? 0;
    return docs.map((d) => {
      const sub = subBy.get(d._id.toString());
      const plan = sub ? planBy.get(sub.planId.toString()) : defaultPlan;
      return {
        id: d._id.toString(),
        name: d.name,
        slug: d.slug,
        status: d.status,
        verificationStatus: (d.verification?.status ??
          'unverified') as AdminOrganizationRow['verificationStatus'],
        submittedAt: d.verification?.submittedAt?.toISOString() ?? null,
        members: count(members, d._id),
        events: count(events, d._id),
        plan: { key: plan?.key ?? 'free', name: plan?.name ?? 'Free', status: sub?.status ?? null },
        createdAt: (d.createdAt ?? new Date(0)).toISOString(),
      };
    });
  }

  async listOrganizations(
    query: Page & {
      q?: string | undefined;
      status?: string | undefined;
      verification?: string | undefined;
    },
  ): Promise<PaginatedResult<AdminOrganizationRow>> {
    const filter: Record<string, unknown> = {};
    if (query.q) {
      const rx = new RegExp(escapeRegex(query.q.trim()), 'i');
      filter.$or = [{ name: rx }, { slug: rx }, { contactEmail: rx }];
    }
    if (query.status) filter.status = query.status;
    if (query.verification) filter['verification.status'] = query.verification;
    const sort: Record<string, 1 | -1> =
      query.verification === 'pending' ? { 'verification.submittedAt': 1 } : { createdAt: -1 };
    const [docs, total] = await Promise.all([
      OrganizationModel.find(filter)
        .select('name slug status verification createdAt')
        .sort({ ...sort, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      OrganizationModel.countDocuments(filter),
    ]);
    return {
      items: await this.orgRows(docs),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }

  async organizationDetail(organizationId: string): Promise<AdminOrganizationDetail> {
    const org = await OrganizationModel.findById(toObjectId(organizationId, orgNotFound)).lean();
    if (!org) throw orgNotFound();
    const [[row], ownerMembership, subscription, usage, activity] = await Promise.all([
      this.orgRows([org]),
      MembershipModel.findOne({ organizationId: org._id, isOwner: true, status: 'active' }).lean(),
      this.plans.subscriptionFor(organizationId),
      this.plans.usage(org._id),
      AuditLogModel.find({ organizationId: org._id }).sort({ createdAt: -1 }).limit(25).lean(),
    ]);
    const owner = ownerMembership
      ? await UserModel.findById(ownerMembership.userId).select('name email').lean()
      : null;
    const v = org.verification;
    return {
      ...row!,
      contactEmail: org.contactEmail ?? null,
      verification: {
        status: v?.status ?? 'unverified',
        submittedAt: v?.submittedAt?.toISOString() ?? null,
        reviewedAt: v?.reviewedAt?.toISOString() ?? null,
        rejectionReason: v?.rejectionReason ?? null,
        details: v
          ? {
              legalName: v.legalName ?? null,
              registrationNumber: v.registrationNumber ?? null,
              note: v.note ?? null,
            }
          : null,
      },
      owner: owner ? { id: owner._id.toString(), name: owner.name, email: owner.email } : null,
      subscription,
      usage,
      recentActivity: await auditDtos(activity),
    };
  }

  /**
   * approve / reject reuse the Module 07 review. request_info sends the
   * application back to the organizer (pending → rejected with the question
   * as reason), who can then resubmit — the existing rejected → pending path.
   */
  async decideVerification(
    actorId: string,
    organizationId: string,
    decision: OrganizationVerificationDecision,
    message: string | null,
    context: RequestContext,
  ): Promise<AdminOrganizationDetail> {
    if (decision !== 'approve' && !message)
      throw AppError.badRequest('A message is required', 'REASON_REQUIRED');
    if (decision === 'request_info') {
      const res = await OrganizationModel.updateOne(
        { _id: toObjectId(organizationId, orgNotFound), 'verification.status': 'pending' },
        {
          $set: {
            'verification.status': 'rejected',
            'verification.reviewedAt': new Date(),
            'verification.reviewedBy': new Types.ObjectId(actorId),
            'verification.rejectionReason': `More information needed: ${message}`,
          },
        },
      );
      if (res.modifiedCount !== 1) {
        throw AppError.conflict(
          'Only pending applications can be sent back',
          'INVALID_VERIFICATION_TRANSITION',
        );
      }
      await this.audit.record({
        action: 'organization.verification_info_requested',
        actorUserId: actorId,
        organizationId,
        metadata: { message },
        context,
      });
    } else {
      await this.organizations.reviewVerification(
        organizationId,
        actorId,
        { decision, ...(message && { reason: message }) },
        context,
      );
    }
    return this.organizationDetail(organizationId);
  }

  async setOrganizationStatus(
    actorId: string,
    organizationId: string,
    status: 'active' | 'suspended',
    reason: string,
    context: RequestContext,
  ): Promise<AdminOrganizationDetail> {
    await this.organizations.setStatus(organizationId, actorId, status, { ...context });
    await this.audit.record({
      action: 'admin.organization_status_reason',
      actorUserId: actorId,
      organizationId,
      metadata: { status, reason },
      context,
    });
    return this.organizationDetail(organizationId);
  }

  // --- Read-only oversight -------------------------------------------------------------------

  private async names(
    orgIds: Types.ObjectId[],
    eventIds: Types.ObjectId[] = [],
    userIds: Types.ObjectId[] = [],
  ) {
    const [orgs, events, users] = await Promise.all([
      OrganizationModel.find({ _id: { $in: orgIds } })
        .select('name')
        .lean(),
      EventModel.find({ _id: { $in: eventIds } })
        .select('title')
        .lean(),
      UserModel.find({ _id: { $in: userIds } })
        .select('email')
        .lean(),
    ]);
    return {
      org: new Map(orgs.map((o) => [o._id.toString(), o.name])),
      event: new Map(events.map((e) => [e._id.toString(), e.title])),
      user: new Map(users.map((u) => [u._id.toString(), u.email])),
    };
  }

  private async bookingRows(
    docs: Awaited<ReturnType<typeof BookingModel.find>>,
  ): Promise<OversightBooking[]> {
    const lean = docs as unknown as {
      _id: Types.ObjectId;
      reference: string;
      organizationId: Types.ObjectId;
      eventId: Types.ObjectId;
      userId: Types.ObjectId;
      status: OversightBooking['status'];
      paymentStatus: OversightBooking['paymentStatus'];
      totalAmount: number;
      refundedAmount?: number;
      needsReview?: boolean;
      reviewReason?: string | null;
      createdAt: Date;
    }[];
    const n = await this.names(
      lean.map((b) => b.organizationId),
      lean.map((b) => b.eventId),
      lean.map((b) => b.userId),
    );
    return lean.map((b) => ({
      id: b._id.toString(),
      reference: b.reference,
      organizationName: n.org.get(b.organizationId.toString()) ?? '',
      eventTitle: n.event.get(b.eventId.toString()) ?? '',
      customerEmail: n.user.get(b.userId.toString()) ?? '',
      status: b.status,
      paymentStatus: b.paymentStatus,
      total: b.totalAmount,
      refundedAmount: b.refundedAmount ?? 0,
      needsReview: b.needsReview ?? false,
      reviewReason: b.reviewReason ?? null,
      createdAt: b.createdAt.toISOString(),
    }));
  }

  async bookings(
    query: Page & { q?: string | undefined; status?: string | undefined },
  ): Promise<PaginatedResult<OversightBooking>> {
    const filter: Record<string, unknown> = {};
    if (query.q) filter.reference = new RegExp(`^${escapeRegex(query.q.trim().toUpperCase())}`);
    if (query.status) filter.status = query.status;
    const [docs, total] = await Promise.all([
      BookingModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      BookingModel.countDocuments(filter),
    ]);
    return {
      items: await this.bookingRows(docs as never),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }

  private async paymentRows(docs: unknown[]): Promise<OversightPayment[]> {
    const lean = docs as {
      _id: Types.ObjectId;
      bookingId: Types.ObjectId;
      organizationId: Types.ObjectId;
      status: string;
      amount: number;
      refundedAmount?: number;
      method?: string | null;
      providerPaymentId?: string | null;
      needsReview?: boolean;
      reviewReason?: string | null;
      createdAt: Date;
    }[];
    const [n, bookings] = await Promise.all([
      this.names(lean.map((p) => p.organizationId)),
      BookingModel.find({ _id: { $in: lean.map((p) => p.bookingId) } })
        .select('reference')
        .lean(),
    ]);
    const ref = new Map(bookings.map((b) => [b._id.toString(), b.reference]));
    return lean.map((p) => ({
      id: p._id.toString(),
      bookingReference: ref.get(p.bookingId.toString()) ?? '',
      organizationName: n.org.get(p.organizationId.toString()) ?? '',
      status: p.status,
      amount: p.amount,
      refundedAmount: p.refundedAmount ?? 0,
      method: p.method ?? null,
      providerPaymentId: p.providerPaymentId ?? null,
      needsReview: p.needsReview ?? false,
      reviewReason: p.reviewReason ?? null,
      createdAt: p.createdAt.toISOString(),
    }));
  }

  async payments(
    query: Page & { status?: string | undefined },
  ): Promise<PaginatedResult<OversightPayment>> {
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    const [docs, total] = await Promise.all([
      PaymentModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      PaymentModel.countDocuments(filter),
    ]);
    return {
      items: await this.paymentRows(docs),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }

  private async refundRows(docs: unknown[]): Promise<OversightRefund[]> {
    const lean = docs as {
      _id: Types.ObjectId;
      bookingId: Types.ObjectId;
      organizationId: Types.ObjectId;
      status: string;
      reason: string;
      amount: number;
      providerRefundId?: string | null;
      failure?: { description?: string | null } | null;
      createdAt: Date;
    }[];
    const [n, bookings] = await Promise.all([
      this.names(lean.map((r) => r.organizationId)),
      BookingModel.find({ _id: { $in: lean.map((r) => r.bookingId) } })
        .select('reference')
        .lean(),
    ]);
    const ref = new Map(bookings.map((b) => [b._id.toString(), b.reference]));
    return lean.map((r) => ({
      id: r._id.toString(),
      bookingReference: ref.get(r.bookingId.toString()) ?? '',
      organizationName: n.org.get(r.organizationId.toString()) ?? '',
      status: r.status,
      reason: r.reason,
      amount: r.amount,
      providerRefundId: r.providerRefundId ?? null,
      failure: r.failure?.description ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async refunds(
    query: Page & { status?: string | undefined },
  ): Promise<PaginatedResult<OversightRefund>> {
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    const [docs, total] = await Promise.all([
      RefundModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      RefundModel.countDocuments(filter),
    ]);
    return {
      items: await this.refundRows(docs),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }

  async tickets(
    query: Page & { q?: string | undefined; status?: string | undefined },
  ): Promise<PaginatedResult<OversightTicket>> {
    const filter: Record<string, unknown> = {};
    if (query.q) filter.ticketId = query.q.trim().toUpperCase();
    if (query.status) filter.status = query.status;
    const [docs, total] = await Promise.all([
      IssuedTicketModel.find(filter)
        .sort({ issuedAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      IssuedTicketModel.countDocuments(filter),
    ]);
    const n = await this.names(docs.map((t) => t.organizationId));
    return {
      items: docs.map((t) => ({
        ticketId: t.ticketId,
        eventTitle: t.snapshot.eventTitle,
        organizationName: n.org.get(t.organizationId.toString()) ?? '',
        holderEmail: t.snapshot.holderEmail,
        status: t.status,
        checkedInAt: t.checkedInAt?.toISOString() ?? null,
        issuedAt: t.issuedAt.toISOString(),
      })),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }

  async checkins(
    query: Page & { result?: string | undefined },
  ): Promise<PaginatedResult<OversightCheckin>> {
    const filter: Record<string, unknown> = {};
    if (query.result) filter.result = query.result;
    const [docs, total] = await Promise.all([
      CheckinLogModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      CheckinLogModel.countDocuments(filter),
    ]);
    const n = await this.names(
      [],
      docs.map((l) => l.eventId),
    );
    return {
      items: docs.map((l) => ({
        id: l._id.toString(),
        eventTitle: n.event.get(l.eventId.toString()) ?? '',
        ticketId: l.ticketId ?? null,
        result: l.result,
        method: l.method,
        staffName: l.staffName ?? null,
        createdAt: (l as unknown as { createdAt: Date }).createdAt.toISOString(),
      })),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }

  /** Things that need a human: paid-but-unfulfilled, failed refunds, dead outbox messages. */
  async exceptions(): Promise<ReconciliationExceptions> {
    const [payments, bookings, refunds, outbox] = await Promise.all([
      PaymentModel.find({ needsReview: true }).sort({ createdAt: -1 }).limit(100).lean(),
      BookingModel.find({ needsReview: true }).sort({ createdAt: -1 }).limit(100).lean(),
      RefundModel.find({ status: 'failed' }).sort({ createdAt: -1 }).limit(100).lean(),
      OutboxMessageModel.find({ status: 'failed' }).sort({ updatedAt: -1 }).limit(100).lean(),
    ]);
    return {
      paymentsNeedingReview: await this.paymentRows(payments),
      bookingsNeedingReview: await this.bookingRows(bookings as never),
      failedRefunds: await this.refundRows(refunds),
      failedOutboxMessages: outbox.map((m) => ({
        id: m._id.toString(),
        type: m.type,
        attempts: m.attempts,
        lastError: m.lastError ?? null,
        updatedAt: (m as unknown as { updatedAt: Date }).updatedAt.toISOString(),
      })),
    };
  }

  // --- Audit log ----------------------------------------------------------------------------

  async auditLog(
    query: Page & {
      action?: string | undefined;
      actor?: string | undefined;
      organizationId?: string | undefined;
      targetType?: string | undefined;
      targetId?: string | undefined;
      from?: Date | undefined;
      to?: Date | undefined;
    },
  ): Promise<PaginatedResult<AdminAuditEntry>> {
    const filter: Record<string, unknown> = {};
    if (query.action) filter.action = new RegExp(`^${escapeRegex(query.action.trim())}`);
    if (query.organizationId) filter.organizationId = new Types.ObjectId(query.organizationId);
    if (query.targetType) filter.targetType = query.targetType;
    if (query.targetId) filter.targetId = query.targetId;
    if (query.actor) {
      const q = query.actor.trim();
      if (Types.ObjectId.isValid(q)) filter.actorUserId = new Types.ObjectId(q);
      else {
        const users = await UserModel.find({ email: new RegExp(`^${escapeRegex(q)}`, 'i') })
          .select('_id')
          .limit(50)
          .lean();
        filter.actorUserId = { $in: users.map((u) => u._id) };
      }
    }
    if (query.from || query.to) {
      filter.createdAt = {
        ...(query.from && { $gte: query.from }),
        ...(query.to && { $lte: query.to }),
      };
    }
    const [docs, total] = await Promise.all([
      AuditLogModel.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean(),
      AuditLogModel.countDocuments(filter),
    ]);
    return {
      items: await auditDtos(docs),
      pagination: paginationMeta(query.page, query.limit, total),
    };
  }
}
