import type { IssuedTicket } from '@eventra/shared';
import { CalendarDays, MapPin } from 'lucide-react';
import { Link } from 'react-router';

import { Badge } from '@/components/ui/badge';
import { formatEventDateTime } from '@/lib/zoned-time';

import { TICKET_STATUS } from './labels';

export function TicketCard({ ticket }: { ticket: IssuedTicket }) {
  const status = TICKET_STATUS[ticket.status];
  const where = ticket.event.online
    ? 'Online'
    : [ticket.event.venueName, ticket.event.address].filter(Boolean).join(' · ');
  return (
    <Link
      to={`/account/tickets/${ticket.ticketId}`}
      className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border p-4 transition-colors hover:border-border-strong"
    >
      <span className="grid gap-1">
        <span className="font-medium">{ticket.event.title}</span>
        <span className="flex items-center gap-1.5 text-sm text-muted">
          <CalendarDays className="size-3.5" aria-hidden />
          {ticket.event.startsAt
            ? formatEventDateTime(ticket.event.startsAt, ticket.event.timezone)
            : 'Date to be announced'}
        </span>
        {where && (
          <span className="flex items-center gap-1.5 text-sm text-muted">
            <MapPin className="size-3.5" aria-hidden />
            {where}
          </span>
        )}
      </span>
      <span className="grid justify-items-end gap-1">
        <Badge variant={status.variant}>{status.label}</Badge>
        <span className="text-sm">{ticket.ticketName}</span>
        <span className="font-mono text-xs text-muted">{ticket.ticketId}</span>
      </span>
    </Link>
  );
}
