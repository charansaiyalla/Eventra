import type { BookingStatus, PaymentStatus } from '../constants/commerce.js';
import type { EventStatus } from '../constants/events.js';
import type { IssuedTicketStatus } from '../constants/digital-tickets.js';
import type { RefundReason, RefundStatus } from '../constants/commerce.js';

/** A day bucket for charts: `date` is YYYY-MM-DD in the organization's reporting zone (Asia/Kolkata). */
export interface DailyAmount {
  date: string;
  /** Integer paise. */
  value: number;
}

export interface StudioUpcomingEvent {
  id: string;
  title: string;
  status: EventStatus;
  startsAt: string | null;
  timezone: string;
  capacity: number;
  sold: number;
  checkedIn: number;
}

/** Organizer dashboard. Sections the caller has no permission for are null. */
export interface StudioDashboard {
  events: {
    counts: Record<EventStatus, number>;
    upcoming: StudioUpcomingEvent[];
  };
  sales: {
    bookingsLast30Days: number;
    ticketsSoldLast30Days: number;
    ticketsSoldAllTime: number;
    pendingRefundRequests: number;
    recentBookings: StudioBookingRow[];
  } | null;
  revenue: {
    currency: string;
    capturedLast30Days: number;
    refundedLast30Days: number;
    netLast30Days: number;
    dailyCaptured: DailyAmount[];
  } | null;
}

export interface StudioBookingRow {
  id: string;
  reference: string;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  event: { id: string; title: string };
  customer: { name: string; email: string };
  quantity: number;
  total: number;
  refundedAmount: number;
  currency: string;
  needsReview: boolean;
  createdAt: string;
}

export interface StudioBookingDetail extends StudioBookingRow {
  items: {
    ticketTypeId: string;
    ticketName: string;
    quantity: number;
    unitPrice: number;
    subtotal: number;
  }[];
  pricing: {
    subtotal: number;
    discount: number;
    tax: number;
    total: number;
    couponCode: string | null;
  };
  confirmedAt: string | null;
  cancelledAt: string | null;
  reviewReason: string | null;
  payments: {
    id: string;
    status: string;
    amount: number;
    method: string | null;
    providerPaymentId: string | null;
    capturedAt: string | null;
    createdAt: string;
  }[];
  refunds: {
    id: string;
    status: RefundStatus;
    reason: RefundReason;
    amount: number;
    createdAt: string;
    processedAt: string | null;
  }[];
  tickets: {
    ticketId: string;
    ticketName: string;
    status: IssuedTicketStatus;
    checkedInAt: string | null;
  }[];
}

export interface StudioEventSummary {
  eventId: string;
  ticketTypes: {
    id: string;
    name: string;
    price: number;
    capacity: number;
    sold: number;
    reserved: number;
    available: number;
  }[];
  bookings: Record<'confirmed' | 'pending' | 'cancelled' | 'refunded' | 'other', number>;
  ticketsIssued: number;
  checkedIn: number;
  revenue: { captured: number; refunded: number; net: number; currency: string } | null;
}

export interface FinanceSummary {
  currency: string;
  range: { from: string; to: string };
  /** Ticket value before discounts and tax, of bookings confirmed in range. */
  grossSales: number;
  discounts: number;
  tax: number;
  /** Money actually captured by Razorpay in range. */
  captured: number;
  /** Refunds Razorpay confirmed as processed in range. */
  refunded: number;
  /** Refunds requested, approved or processing (not yet money out). */
  pendingRefunds: number;
  /** captured − refunded. Before any fees. */
  net: number;
  /** Only when PLATFORM_FEE_BPS is configured; otherwise null (never invented). */
  platformFee: number | null;
  platformFeeBps: number | null;
  /** Provider fees are not reported by our integration; see Razorpay settlements. */
  providerFee: null;
  netAfterFees: number | null;
  /** Captured payments that could not be fulfilled and await refund/review. */
  exceptions: { count: number; amount: number };
  byEvent: {
    eventId: string;
    title: string;
    ticketsSold: number;
    captured: number;
    refunded: number;
    net: number;
  }[];
  byMethod: { method: string; captured: number; count: number }[];
  dailyCaptured: DailyAmount[];
  dailyRefunded: DailyAmount[];
}

export interface LedgerEntry {
  id: string;
  type: 'payment' | 'refund';
  occurredAt: string;
  /** Positive for money in, negative for money out (paise). */
  amount: number;
  currency: string;
  bookingId: string;
  bookingReference: string;
  eventTitle: string;
  customerName: string;
  method: string | null;
  providerReference: string | null;
}

export interface CheckinOverviewEvent {
  id: string;
  title: string;
  status: EventStatus;
  startsAt: string | null;
  timezone: string;
  admissible: number;
  checkedIn: number;
}
