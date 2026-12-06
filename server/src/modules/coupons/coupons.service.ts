import type { Coupon, CouponDiscountType, PaginatedResult } from '@eventra/shared';
import { Types, type ClientSession } from 'mongoose';

import type { OrganizationContext } from '../../middleware/authorize.middleware.js';
import { AppError } from '../../utils/app-error.js';
import { isDuplicateKey, paginationMeta, toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import { couponDiscount } from '../bookings/pricing.js';
import { EventModel } from '../events/event.model.js';

import {
  CouponCustomerUseModel,
  CouponModel,
  CouponRedemptionModel,
  type CouponRecord,
} from './coupon.model.js';

type LeanCoupon = CouponRecord & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };

export interface CouponInputParsed {
  code: string;
  description?: string | null | undefined;
  discountType: CouponDiscountType;
  discountValue: number;
  eventIds?: string[] | undefined;
  startsAt?: Date | null | undefined;
  expiresAt?: Date | null | undefined;
  minPurchaseAmount?: number | undefined;
  maxDiscountAmount?: number | null | undefined;
  totalRedemptionLimit?: number | null | undefined;
  perCustomerLimit?: number | undefined;
}

export class CouponError extends AppError {
  constructor(code: string, message: string) {
    super({ statusCode: 409, code, message });
  }
}

const notFound = () => AppError.notFound('Coupon not found', 'COUPON_NOT_FOUND');

export interface ApplicableCoupon {
  coupon: LeanCoupon;
  discount: number;
}

/**
 * Coupons: organizer management, checkout validation and atomic redemption.
 * Limits are enforced with conditional `$inc` inside the booking transaction:
 * `redemptionCount < totalRedemptionLimit` and `used < perCustomerLimit`.
 */
export class CouponsService {
  constructor(private readonly audit: AuditService) {}

  serialize(c: LeanCoupon): Coupon {
    return {
      id: c._id.toString(),
      code: c.code,
      description: c.description ?? null,
      discountType: c.discountType,
      discountValue: c.discountValue,
      eventIds: (c.eventIds ?? []).map(String),
      startsAt: c.startsAt?.toISOString() ?? null,
      expiresAt: c.expiresAt?.toISOString() ?? null,
      minPurchaseAmount: c.minPurchaseAmount,
      maxDiscountAmount: c.maxDiscountAmount ?? null,
      totalRedemptionLimit: c.totalRedemptionLimit ?? null,
      perCustomerLimit: c.perCustomerLimit,
      redemptionCount: c.redemptionCount,
      isActive: c.isActive,
      createdAt: c.createdAt.toISOString(),
    };
  }

  // --- Organizer management ------------------------------------------------------------

  private validate(input: Partial<CouponInputParsed>): void {
    if (
      input.discountType === 'percentage' &&
      input.discountValue !== undefined &&
      input.discountValue > 10_000
    ) {
      throw AppError.badRequest('A percentage discount is at most 100%', 'INVALID_COUPON');
    }
    if (input.startsAt && input.expiresAt && input.expiresAt <= input.startsAt) {
      throw AppError.badRequest('The coupon must expire after it starts', 'INVALID_COUPON');
    }
  }

  private async eventIdsOf(
    org: OrganizationContext,
    ids: string[] | undefined,
  ): Promise<Types.ObjectId[] | undefined> {
    if (ids === undefined) return undefined;
    const unique = [...new Set(ids)].map((id) => new Types.ObjectId(id));
    if (unique.length === 0) return [];
    // Only this organization's events (no cross-tenant coupons).
    const count = await EventModel.countDocuments({
      _id: { $in: unique },
      organizationId: org.organizationId,
    });
    if (count !== unique.length)
      throw AppError.badRequest('Coupons can only target your own events', 'INVALID_COUPON');
    return unique;
  }

  async list(
    org: OrganizationContext,
    page: number,
    limit: number,
  ): Promise<PaginatedResult<Coupon>> {
    const filter = { organizationId: new Types.ObjectId(org.organizationId) };
    const [docs, total] = await Promise.all([
      CouponModel.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      CouponModel.countDocuments(filter),
    ]);
    return {
      items: docs.map((d) => this.serialize(d as LeanCoupon)),
      pagination: paginationMeta(page, limit, total),
    };
  }

  async create(
    org: OrganizationContext,
    userId: string,
    input: CouponInputParsed,
    context: RequestContext,
  ): Promise<Coupon> {
    this.validate(input);
    try {
      const doc = await CouponModel.create({
        organizationId: org.organizationId,
        code: input.code,
        description: input.description ?? null,
        discountType: input.discountType,
        discountValue: input.discountValue,
        eventIds: (await this.eventIdsOf(org, input.eventIds)) ?? [],
        startsAt: input.startsAt ?? null,
        expiresAt: input.expiresAt ?? null,
        minPurchaseAmount: input.minPurchaseAmount ?? 0,
        maxDiscountAmount: input.maxDiscountAmount ?? null,
        totalRedemptionLimit: input.totalRedemptionLimit ?? null,
        perCustomerLimit: input.perCustomerLimit ?? 1,
        createdBy: userId,
        updatedBy: userId,
      });
      await this.audit.record({
        action: 'coupon.created',
        actorUserId: userId,
        organizationId: org.organizationId,
        target: { type: 'coupon', id: doc._id.toString() },
        metadata: {
          code: input.code,
          discountType: input.discountType,
          discountValue: input.discountValue,
        },
        context,
      });
      return this.serialize(doc.toObject());
    } catch (err) {
      if (isDuplicateKey(err, 'org_code_unique'))
        throw AppError.conflict('A coupon with this code exists', 'COUPON_CODE_TAKEN');
      throw err;
    }
  }

  async update(
    org: OrganizationContext,
    userId: string,
    couponId: string,
    input: Partial<CouponInputParsed> & { isActive?: boolean | undefined },
    context: RequestContext,
  ): Promise<Coupon> {
    const current = (await CouponModel.findOne({
      _id: toObjectId(couponId, notFound),
      organizationId: org.organizationId,
    }).lean()) as LeanCoupon | null;
    if (!current) throw notFound();
    this.validate({
      discountType: input.discountType ?? current.discountType,
      discountValue: input.discountValue ?? current.discountValue,
      startsAt: input.startsAt === undefined ? current.startsAt : input.startsAt,
      expiresAt: input.expiresAt === undefined ? current.expiresAt : input.expiresAt,
    });
    if (
      input.totalRedemptionLimit !== undefined &&
      input.totalRedemptionLimit !== null &&
      input.totalRedemptionLimit < current.redemptionCount
    ) {
      throw AppError.conflict(
        `The limit can't go below the ${current.redemptionCount} uses so far`,
        'COUPON_LIMIT_BELOW_USAGE',
      );
    }
    const set: Record<string, unknown> = { updatedBy: new Types.ObjectId(userId) };
    for (const key of [
      'code',
      'description',
      'discountType',
      'discountValue',
      'startsAt',
      'expiresAt',
      'minPurchaseAmount',
      'maxDiscountAmount',
      'totalRedemptionLimit',
      'perCustomerLimit',
      'isActive',
    ] as const) {
      if (input[key] !== undefined) set[key] = input[key];
    }
    const eventIds = await this.eventIdsOf(org, input.eventIds);
    if (eventIds) set.eventIds = eventIds;
    try {
      const doc = (await CouponModel.findOneAndUpdate(
        { _id: current._id, organizationId: org.organizationId },
        { $set: set },
        { returnDocument: 'after' },
      ).lean()) as LeanCoupon;
      await this.audit.record({
        action: 'coupon.updated',
        actorUserId: userId,
        organizationId: org.organizationId,
        target: { type: 'coupon', id: couponId },
        metadata: { fields: Object.keys(input) },
        context,
      });
      return this.serialize(doc);
    } catch (err) {
      if (isDuplicateKey(err, 'org_code_unique'))
        throw AppError.conflict('A coupon with this code exists', 'COUPON_CODE_TAKEN');
      throw err;
    }
  }

  // --- Checkout ------------------------------------------------------------------------

  /** Read-side validation for a checkout (the transaction re-checks the limits). */
  async findApplicable(
    rawCode: string,
    event: { _id: Types.ObjectId; organizationId: Types.ObjectId },
    userId: string,
    subtotal: number,
    now = new Date(),
  ): Promise<ApplicableCoupon> {
    const code = rawCode.trim().toUpperCase();
    const coupon = (await CouponModel.findOne({
      organizationId: event.organizationId,
      code,
    }).lean()) as LeanCoupon | null;
    if (!coupon) throw new CouponError('COUPON_NOT_FOUND', "This code isn't valid for this event");
    if (!coupon.isActive) throw new CouponError('COUPON_INACTIVE', 'This code is no longer active');
    if (coupon.startsAt && now < coupon.startsAt)
      throw new CouponError('COUPON_NOT_STARTED', "This code can't be used yet");
    if (coupon.expiresAt && now >= coupon.expiresAt)
      throw new CouponError('COUPON_EXPIRED', 'This code has expired');
    if (coupon.eventIds.length > 0 && !coupon.eventIds.some((id) => id.equals(event._id))) {
      throw new CouponError('COUPON_NOT_APPLICABLE', "This code isn't valid for this event");
    }
    if (subtotal < coupon.minPurchaseAmount) {
      throw new CouponError('COUPON_MIN_PURCHASE', 'Your order is below the minimum for this code');
    }
    if (
      coupon.totalRedemptionLimit !== null &&
      coupon.totalRedemptionLimit !== undefined &&
      coupon.redemptionCount >= coupon.totalRedemptionLimit
    ) {
      throw new CouponError('COUPON_LIMIT_REACHED', 'This code has been fully used');
    }
    const uses = await CouponCustomerUseModel.findOne({ couponId: coupon._id, userId }).lean();
    if ((uses?.used ?? 0) >= coupon.perCustomerLimit) {
      throw new CouponError('COUPON_ALREADY_USED', "You've already used this code");
    }
    const discount = couponDiscount(subtotal, {
      discountType: coupon.discountType,
      discountValue: coupon.discountValue,
      minPurchaseAmount: coupon.minPurchaseAmount,
      maxDiscountAmount: coupon.maxDiscountAmount ?? null,
    });
    return { coupon, discount };
  }

  /** Inside the booking transaction: claims one use atomically or throws (aborting the booking). */
  async reserveInSession(
    session: ClientSession,
    coupon: LeanCoupon,
    userId: string,
    bookingId: Types.ObjectId,
    discount: number,
  ): Promise<void> {
    const limitFilter: Record<string, unknown> = { _id: coupon._id, isActive: true };
    if (coupon.totalRedemptionLimit !== null && coupon.totalRedemptionLimit !== undefined) {
      limitFilter.redemptionCount = { $lt: coupon.totalRedemptionLimit };
    }
    const taken = await CouponModel.updateOne(
      limitFilter,
      { $inc: { redemptionCount: 1 } },
      { session },
    );
    if (taken.modifiedCount !== 1)
      throw new CouponError('COUPON_LIMIT_REACHED', 'This code has been fully used');

    await CouponCustomerUseModel.updateOne(
      { couponId: coupon._id, userId },
      { $setOnInsert: { couponId: coupon._id, userId, used: 0 } },
      { upsert: true, session },
    );
    const mine = await CouponCustomerUseModel.updateOne(
      { couponId: coupon._id, userId, used: { $lt: coupon.perCustomerLimit } },
      { $inc: { used: 1 } },
      { session },
    );
    if (mine.modifiedCount !== 1)
      throw new CouponError('COUPON_ALREADY_USED', "You've already used this code");

    await CouponRedemptionModel.create(
      [{ couponId: coupon._id, userId, bookingId, status: 'reserved', discount }],
      { session },
    );
  }

  async redeemInSession(session: ClientSession, bookingId: Types.ObjectId): Promise<void> {
    await CouponRedemptionModel.updateOne(
      { bookingId, status: 'reserved' },
      { $set: { status: 'redeemed' } },
      { session },
    );
  }

  /** Gives a reserved use back (booking expired / cancelled / failed). Exactly once. */
  async releaseInSession(session: ClientSession, bookingId: Types.ObjectId): Promise<boolean> {
    const redemption = await CouponRedemptionModel.findOneAndUpdate(
      { bookingId, status: 'reserved' },
      { $set: { status: 'released' } },
      { session, returnDocument: 'after' },
    ).lean();
    if (!redemption) return false;
    await CouponModel.updateOne(
      { _id: redemption.couponId, redemptionCount: { $gt: 0 } },
      { $inc: { redemptionCount: -1 } },
      { session },
    );
    await CouponCustomerUseModel.updateOne(
      { couponId: redemption.couponId, userId: redemption.userId, used: { $gt: 0 } },
      { $inc: { used: -1 } },
      { session },
    );
    return true;
  }
}
