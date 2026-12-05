import { MIN_CHARGE_PAISE, type CouponDiscountType } from '@eventra/shared';

/*
 * Checkout arithmetic. Everything is integer paise; no floating-point value
 * is ever stored or compared. The only divisions are percentage/tax
 * calculations, done in integers with explicit rounding:
 *   - percentage discounts round DOWN (never give more than the stated rate);
 *   - tax rounds HALF UP to the nearest paisa.
 */

export interface PricingLine {
  unitPrice: number;
  quantity: number;
}

export interface CouponTerms {
  discountType: CouponDiscountType;
  /** fixed: paise; percentage: basis points. */
  discountValue: number;
  minPurchaseAmount: number;
  maxDiscountAmount: number | null;
}

function assertPaise(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError(`${name} must be a non-negative integer (paise)`);
}

export function subtotalOf(lines: readonly PricingLine[]): number {
  return lines.reduce((sum, line) => {
    assertPaise(line.unitPrice, 'unitPrice');
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1)
      throw new RangeError('quantity must be a positive integer');
    return sum + line.unitPrice * line.quantity;
  }, 0);
}

/** floor(amount * bps / 10000) in exact integer arithmetic. */
export function bpsOfFloor(amount: number, bps: number): number {
  return Number((BigInt(amount) * BigInt(bps)) / 10_000n);
}

/** round-half-up(amount * bps / 10000) in exact integer arithmetic. */
export function bpsOfRoundHalfUp(amount: number, bps: number): number {
  return Number((BigInt(amount) * BigInt(bps) + 5_000n) / 10_000n);
}

/**
 * Discount for a coupon on a subtotal. Never exceeds the subtotal, respects
 * the maximum, and never leaves a payable amount below the minimum charge
 * (0 < total < ₹1 is clamped up to ₹1, since it can't be charged).
 */
export function couponDiscount(subtotal: number, terms: CouponTerms): number {
  assertPaise(subtotal, 'subtotal');
  if (subtotal < terms.minPurchaseAmount) return 0;
  let discount =
    terms.discountType === 'fixed'
      ? terms.discountValue
      : bpsOfFloor(subtotal, terms.discountValue);
  if (terms.maxDiscountAmount !== null) discount = Math.min(discount, terms.maxDiscountAmount);
  discount = Math.min(discount, subtotal);
  const remaining = subtotal - discount;
  if (remaining > 0 && remaining < MIN_CHARGE_PAISE)
    discount = Math.max(0, subtotal - MIN_CHARGE_PAISE);
  return discount;
}

export interface Breakdown {
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
}

/** Tax applies to the discounted amount. */
export function breakdown(
  lines: readonly PricingLine[],
  discount: number,
  taxBps: number,
): Breakdown {
  const subtotal = subtotalOf(lines);
  assertPaise(discount, 'discount');
  if (discount > subtotal) throw new RangeError('discount exceeds subtotal');
  const taxable = subtotal - discount;
  const tax = taxBps > 0 ? bpsOfRoundHalfUp(taxable, taxBps) : 0;
  return { subtotal, discount, tax, total: taxable + tax };
}
