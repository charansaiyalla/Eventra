import type {
  BookingStatus,
  CouponDiscountType,
  PaymentStatus,
  RefundReason,
  RefundStatus,
} from '../constants/commerce.js';

export interface BookingItem {
  ticketTypeId: string;
  ticketName: string;
  ticketDescription: string | null;
  quantity: number;
  /** Paise, snapshotted at checkout. */
  unitPrice: number;
  subtotal: number;
}

/** Server-computed price breakdown (integer paise). The client never computes totals. */
export interface PriceBreakdown {
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  currency: string;
  coupon: { code: string; discountType: CouponDiscountType; discountValue: number } | null;
}

export interface CheckoutQuote extends PriceBreakdown {
  groupId: string;
  expiresAt: string;
  couponError: { code: string; message: string } | null;
}

export interface Booking {
  id: string;
  reference: string;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  event: {
    id: string;
    slug: string;
    title: string;
    startsAt: string;
    timezone: string;
    venueName: string | null;
    city: string | null;
  };
  items: BookingItem[];
  quantity: number;
  pricing: PriceBreakdown;
  reservationGroupId: string;
  /** Payment must complete before this (while the reservation holds the tickets). */
  expiresAt: string;
  createdAt: string;
  confirmedAt: string | null;
  cancelledAt: string | null;
  /** Paise refunded so far. */
  refundedAmount: number;
}

export interface Coupon {
  id: string;
  code: string;
  description: string | null;
  discountType: CouponDiscountType;
  /** fixed: paise; percentage: basis points (1250 = 12.5%). */
  discountValue: number;
  eventIds: string[];
  startsAt: string | null;
  expiresAt: string | null;
  minPurchaseAmount: number;
  maxDiscountAmount: number | null;
  totalRedemptionLimit: number | null;
  perCustomerLimit: number;
  redemptionCount: number;
  isActive: boolean;
  createdAt: string;
}

export interface CouponInput {
  code: string;
  description?: string | null;
  discountType: CouponDiscountType;
  discountValue: number;
  eventIds?: string[];
  startsAt?: string | null;
  expiresAt?: string | null;
  minPurchaseAmount?: number;
  maxDiscountAmount?: number | null;
  totalRedemptionLimit?: number | null;
  perCustomerLimit?: number;
}

/** Organizer view of a booking. Customer contact is limited to what's needed to serve them. */
export interface OrganizerBooking {
  id: string;
  reference: string;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  customer: { name: string; email: string };
  quantity: number;
  total: number;
  currency: string;
  createdAt: string;
}

export interface Refund {
  id: string;
  bookingId: string;
  bookingReference: string;
  amount: number;
  currency: string;
  reason: RefundReason;
  customerNote: string | null;
  status: RefundStatus;
  rejectionReason: string | null;
  failure: { code: string | null; description: string | null } | null;
  createdAt: string;
  approvedAt: string | null;
  processedAt: string | null;
  customer?: { name: string; email: string };
  eventTitle?: string;
}

export interface RefundEligibility {
  eligible: boolean;
  /** Why not (when not eligible), in plain words. */
  reason: string | null;
  /** Paise the customer would get back under the event's rules. */
  amount: number;
  refundBps: number;
  requiresApproval: boolean;
  /** Free bookings are simply cancelled (nothing to refund). */
  cancelOnly: boolean;
  refundedSoFar: number;
}
