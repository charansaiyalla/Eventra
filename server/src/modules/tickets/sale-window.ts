import type { TicketSaleState } from '@eventra/shared';

export interface SaleEventFacts {
  status: string;
  endsAt?: Date | null | undefined;
  salesStartAt?: Date | null | undefined;
  salesEndAt?: Date | null | undefined;
}

export interface SaleTicketFacts {
  status: string;
  visibility?: string;
  availableQuantity: number;
  salesStartAt?: Date | null | undefined;
  salesEndAt?: Date | null | undefined;
}

/**
 * The effective sales window: the narrowest of the event's and the ticket's
 * windows. Sales always close when the event ends at the latest.
 */
export function effectiveWindow(
  event: SaleEventFacts,
  ticket: SaleTicketFacts,
): { start: Date | null; end: Date | null } {
  const starts = [event.salesStartAt, ticket.salesStartAt].filter((d): d is Date => Boolean(d));
  const ends = [event.salesEndAt, ticket.salesEndAt, event.endsAt].filter((d): d is Date =>
    Boolean(d),
  );
  return {
    start: starts.length ? new Date(Math.max(...starts.map((d) => d.getTime()))) : null,
    end: ends.length ? new Date(Math.min(...ends.map((d) => d.getTime()))) : null,
  };
}

/** Single source of truth for "can this ticket be bought now?" (UI and reservations). */
export function saleState(
  event: SaleEventFacts,
  ticket: SaleTicketFacts,
  now = new Date(),
): TicketSaleState {
  if (event.status !== 'published') return 'event_unavailable';
  if (ticket.status !== 'active' || ticket.visibility === 'hidden') return 'inactive';
  const { start, end } = effectiveWindow(event, ticket);
  if (start && now < start) return 'not_started';
  if (end && now >= end) return 'ended';
  if (ticket.availableQuantity <= 0) return 'sold_out';
  return 'on_sale';
}
