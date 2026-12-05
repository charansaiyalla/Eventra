import type { BookingStatus, PaymentStatus } from '@eventra/shared';

import type { BadgeProps } from '@/components/ui/badge';

export const BOOKING_STATUS: Record<
  BookingStatus,
  { label: string; variant: BadgeProps['variant'] }
> = {
  pending_payment: { label: 'Awaiting payment', variant: 'warning' },
  confirmed: { label: 'Confirmed', variant: 'success' },
  payment_failed: { label: 'Payment failed', variant: 'danger' },
  expired: { label: 'Expired', variant: 'neutral' },
  cancelled: { label: 'Cancelled', variant: 'neutral' },
  refund_pending: { label: 'Refund pending', variant: 'warning' },
  partially_refunded: { label: 'Partially refunded', variant: 'accent' },
  refunded: { label: 'Refunded', variant: 'neutral' },
};

export const PAYMENT_STATUS: Record<PaymentStatus, string> = {
  unpaid: 'Not paid',
  pending: 'Payment processing',
  paid: 'Paid',
  failed: 'Payment failed',
  not_required: 'No payment needed',
  refund_pending: 'Refund in progress',
  partially_refunded: 'Partially refunded',
  refunded: 'Refunded',
};
