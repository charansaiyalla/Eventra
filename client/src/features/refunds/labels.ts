import type { RefundReason, RefundStatus } from '@eventra/shared';

import type { BadgeProps } from '@/components/ui/badge';

export const REFUND_STATUS: Record<
  RefundStatus,
  { label: string; variant: BadgeProps['variant'] }
> = {
  requested: { label: 'Requested', variant: 'warning' },
  approved: { label: 'Approved', variant: 'accent' },
  processing: { label: 'Processing', variant: 'accent' },
  succeeded: { label: 'Refunded', variant: 'success' },
  failed: { label: 'Failed', variant: 'danger' },
  rejected: { label: 'Declined', variant: 'neutral' },
};

export const REFUND_REASON: Record<RefundReason, string> = {
  customer_request: 'Customer cancellation',
  event_cancelled: 'Event cancelled',
  organizer_initiated: 'Issued by organizer',
  inventory_unavailable: 'Paid after tickets sold out',
  duplicate_payment: 'Duplicate payment',
  amount_mismatch: 'Payment amount mismatch',
};
