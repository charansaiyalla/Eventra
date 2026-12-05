/** Reservation lifecycle: active -> confirmed | expired | cancelled (all terminal). */
export const RESERVATION_STATUSES = ['active', 'confirmed', 'expired', 'cancelled'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/** Ticket types per reservation group (one checkout). */
export const MAX_RESERVATION_ITEMS = 5;

/** Booking lifecycle (kept separate from payment status). Documented in docs/bookings.md. */
export const BOOKING_STATUSES = [
  'pending_payment',
  'confirmed',
  'payment_failed',
  'expired',
  'cancelled',
  'refund_pending',
  'partially_refunded',
  'refunded',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const BOOKING_TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  pending_payment: ['confirmed', 'payment_failed', 'expired', 'cancelled'],
  payment_failed: ['pending_payment', 'confirmed', 'expired', 'cancelled'],
  // A payment that arrives after expiry is reconciled: confirmed if the tickets
  // can still be secured, otherwise refunded.
  expired: ['confirmed', 'refund_pending'],
  confirmed: ['refund_pending', 'partially_refunded', 'refunded', 'cancelled'],
  refund_pending: ['confirmed', 'partially_refunded', 'refunded'],
  partially_refunded: ['refund_pending', 'refunded'],
  cancelled: [],
  refunded: [],
};

export const PAYMENT_STATUSES = [
  'unpaid',
  'pending',
  'paid',
  'failed',
  'not_required',
  'refund_pending',
  'partially_refunded',
  'refunded',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const COUPON_DISCOUNT_TYPES = ['fixed', 'percentage'] as const;
export type CouponDiscountType = (typeof COUPON_DISCOUNT_TYPES)[number];

/** Smallest chargeable amount (paise): a discount never leaves 0 < total < this. */
export const MIN_CHARGE_PAISE = 100;

export const REFUND_STATUSES = [
  'requested',
  'approved',
  'processing',
  'succeeded',
  'failed',
  'rejected',
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const REFUND_REASONS = [
  'customer_request',
  'event_cancelled',
  'organizer_initiated',
  'inventory_unavailable',
  'duplicate_payment',
  'amount_mismatch',
] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

/** Refunds that still hold part of the refundable balance. */
export const OPEN_REFUND_STATUSES: readonly RefundStatus[] = [
  'requested',
  'approved',
  'processing',
];
