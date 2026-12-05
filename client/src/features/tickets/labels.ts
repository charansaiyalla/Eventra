import type { TicketKind, TicketSaleState } from '@eventra/shared';

import type { BadgeProps } from '@/components/ui/badge';

export const KIND_LABELS: Record<TicketKind, string> = {
  general: 'General admission',
  early_bird: 'Early bird',
  vip: 'VIP',
  student: 'Student',
  group: 'Group',
  complimentary: 'Complimentary',
  other: 'Other',
};

export const SALE_STATE: Record<
  TicketSaleState,
  { label: string; variant: BadgeProps['variant'] }
> = {
  on_sale: { label: 'On sale', variant: 'success' },
  not_started: { label: 'Not on sale yet', variant: 'outline' },
  ended: { label: 'Sales ended', variant: 'neutral' },
  sold_out: { label: 'Sold out', variant: 'danger' },
  inactive: { label: 'Inactive', variant: 'outline' },
  event_unavailable: { label: 'Event not published', variant: 'outline' },
};
