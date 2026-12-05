import { BOOKING_TRANSITIONS } from '@eventra/shared';
import { describe, expect, it } from 'vitest';

import { assertBookingTransition } from '../../src/modules/bookings/bookings.service.js';
import {
  bpsOfFloor,
  bpsOfRoundHalfUp,
  breakdown,
  couponDiscount,
  subtotalOf,
} from '../../src/modules/bookings/pricing.js';

const percent = (bps: number, extra: Partial<Parameters<typeof couponDiscount>[1]> = {}) => ({
  discountType: 'percentage' as const,
  discountValue: bps,
  minPurchaseAmount: 0,
  maxDiscountAmount: null,
  ...extra,
});
const fixed = (paise: number, extra: Partial<Parameters<typeof couponDiscount>[1]> = {}) => ({
  discountType: 'fixed' as const,
  discountValue: paise,
  minPurchaseAmount: 0,
  maxDiscountAmount: null,
  ...extra,
});

describe('integer money arithmetic', () => {
  it('sums lines in paise and rejects non-integer money', () => {
    expect(
      subtotalOf([
        { unitPrice: 49_900, quantity: 3 },
        { unitPrice: 1, quantity: 7 },
      ]),
    ).toBe(149_707);
    expect(() => subtotalOf([{ unitPrice: 499.5, quantity: 1 }])).toThrow(RangeError);
    expect(() => subtotalOf([{ unitPrice: 100, quantity: 0 }])).toThrow(RangeError);
  });

  it('computes basis points exactly, with explicit rounding', () => {
    expect(bpsOfFloor(99_999, 1_250)).toBe(12_499); // 12499.875 floored
    expect(bpsOfRoundHalfUp(99_999, 1_800)).toBe(18_000); // 17999.82 -> 18000
    expect(bpsOfRoundHalfUp(25, 2_000)).toBe(5); // exactly .0
    expect(bpsOfRoundHalfUp(5, 1_000)).toBe(1); // 0.5 rounds up
    // Large values stay exact (no float drift).
    expect(bpsOfFloor(9_007_199_254_740, 3_333)).toBe(3_002_099_511_604); // 3002099511604.842
  });
});

describe('coupon discounts', () => {
  it('rounds percentage discounts down and caps them', () => {
    expect(couponDiscount(99_999, percent(1_250))).toBe(12_499);
    expect(couponDiscount(1_000_000, percent(5_000, { maxDiscountAmount: 100_000 }))).toBe(100_000);
  });

  it('never discounts below zero or into an unchargeable amount', () => {
    expect(couponDiscount(40_000, fixed(50_000))).toBe(40_000); // free order
    expect(couponDiscount(10_050, fixed(10_000))).toBe(9_950); // leaves ₹1, not 50 paise
    expect(couponDiscount(40_000, percent(10_000))).toBe(40_000); // 100% off
  });

  it('honours the minimum purchase', () => {
    expect(couponDiscount(9_999, fixed(1_000, { minPurchaseAmount: 10_000 }))).toBe(0);
    expect(couponDiscount(10_000, fixed(1_000, { minPurchaseAmount: 10_000 }))).toBe(1_000);
  });
});

describe('breakdown', () => {
  it('applies tax to the discounted amount and totals in integers', () => {
    expect(breakdown([{ unitPrice: 49_900, quantity: 2 }], 10_000, 1_800)).toEqual({
      subtotal: 99_800,
      discount: 10_000,
      tax: 16_164, // 89800 * 18% = 16164
      total: 105_964,
    });
    expect(breakdown([{ unitPrice: 33_333, quantity: 3 }], 0, 0)).toEqual({
      subtotal: 99_999,
      discount: 0,
      tax: 0,
      total: 99_999,
    });
    expect(() => breakdown([{ unitPrice: 100, quantity: 1 }], 200, 0)).toThrow(RangeError);
  });
});

describe('booking state machine', () => {
  it('allows only listed transitions', () => {
    expect(() => assertBookingTransition('pending_payment', 'confirmed')).not.toThrow();
    expect(() => assertBookingTransition('confirmed', 'pending_payment')).toThrow();
    expect(() => assertBookingTransition('refunded', 'confirmed')).toThrow();
    expect(() => assertBookingTransition('cancelled', 'confirmed')).toThrow();
    expect(BOOKING_TRANSITIONS.refunded).toEqual([]);
  });
});
