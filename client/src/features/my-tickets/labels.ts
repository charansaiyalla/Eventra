import type { IssuedTicketStatus, MyTicketFilter } from '@eventra/shared';

import type { BadgeProps } from '@/components/ui/badge';

export const TICKET_STATUS: Record<
  IssuedTicketStatus,
  { label: string; variant: NonNullable<BadgeProps['variant']>; help: string }
> = {
  valid: { label: 'Valid', variant: 'success', help: 'Show the code at the entrance.' },
  used: { label: 'Checked in', variant: 'neutral', help: 'This ticket has already been used.' },
  cancelled: {
    label: 'Cancelled',
    variant: 'warning',
    help: 'This ticket was cancelled and no longer admits entry.',
  },
  refunded: {
    label: 'Refunded',
    variant: 'warning',
    help: 'This ticket was refunded and no longer admits entry.',
  },
  revoked: {
    label: 'Revoked',
    variant: 'danger',
    help: 'The organizer revoked this ticket. It no longer admits entry.',
  },
};

export const TICKET_FILTER_LABELS: Record<MyTicketFilter, string> = {
  upcoming: 'Upcoming',
  past: 'Past',
  used: 'Used',
  cancelled: 'Cancelled',
};
