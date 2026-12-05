import { COUPON_DISCOUNT_TYPES } from '@eventra/shared';
import { model, Schema, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

/**
 * Organization coupons. `redemptionCount` counts reserved + redeemed uses and
 * is only ever changed with conditional `$inc`, so concurrent checkouts can't
 * exceed `totalRedemptionLimit`.
 */
const couponSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    code: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      match: /^[A-Z0-9_-]{3,30}$/,
    },
    description: { type: String, default: null, maxlength: 200 },
    discountType: { type: String, enum: COUPON_DISCOUNT_TYPES, required: true },
    /** fixed: paise; percentage: basis points (1..10000). */
    discountValue: { type: Number, required: true, min: 1, validate: Number.isInteger },
    /** Empty: every event of the organization. */
    eventIds: { type: [Schema.Types.ObjectId], default: [] },
    startsAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    minPurchaseAmount: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    maxDiscountAmount: { type: Number, default: null, min: 1 },
    totalRedemptionLimit: { type: Number, default: null, min: 1 },
    perCustomerLimit: { type: Number, default: 1, min: 1 },
    redemptionCount: { type: Number, default: 0, min: 0 },
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { ...baseSchemaOptions, collection: 'coupons' },
);

couponSchema.index({ organizationId: 1, code: 1 }, { unique: true, name: 'org_code_unique' });
couponSchema.index({ organizationId: 1, createdAt: -1 }, { name: 'org_recent' });

export type CouponRecord = InferSchemaType<typeof couponSchema>;
export const CouponModel = model('Coupon', couponSchema);

/**
 * One use of a coupon by a booking. `reserved` while the booking awaits
 * payment, `redeemed` once confirmed, `released` if the booking didn't
 * complete (the counters are given back exactly once, by the status flip).
 */
const couponRedemptionSchema = new Schema(
  {
    couponId: { type: Schema.Types.ObjectId, ref: 'Coupon', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking', required: true },
    status: { type: String, enum: ['reserved', 'redeemed', 'released'], default: 'reserved' },
    discount: { type: Number, required: true, min: 0 },
  },
  { ...baseSchemaOptions, collection: 'coupon_redemptions' },
);
couponRedemptionSchema.index({ bookingId: 1 }, { unique: true, name: 'booking_unique' });
couponRedemptionSchema.index({ couponId: 1, userId: 1, status: 1 }, { name: 'coupon_user_status' });

export const CouponRedemptionModel = model('CouponRedemption', couponRedemptionSchema);

/** Uses per (coupon, customer), incremented conditionally for the per-customer limit. */
const couponCustomerUseSchema = new Schema(
  {
    couponId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, required: true },
    used: { type: Number, default: 0, min: 0 },
  },
  { ...baseSchemaOptions, collection: 'coupon_customer_uses' },
);
couponCustomerUseSchema.index(
  { couponId: 1, userId: 1 },
  { unique: true, name: 'coupon_user_unique' },
);

export const CouponCustomerUseModel = model('CouponCustomerUse', couponCustomerUseSchema);
