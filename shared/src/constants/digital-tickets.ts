/**
 * Issued (digital) tickets: one per admitted person, created when a booking
 * is confirmed. Distinct from ticket TYPES (the inventory a buyer chooses).
 *
 *   valid ──check-in──▶ used ──audited reversal──▶ valid
 *     ├──▶ cancelled ──refund completes──▶ refunded
 *     ├──▶ refunded
 *     └──▶ revoked
 */
export const ISSUED_TICKET_STATUSES = [
  'valid',
  'used',
  'cancelled',
  'refunded',
  'revoked',
] as const;
export type IssuedTicketStatus = (typeof ISSUED_TICKET_STATUSES)[number];

export const ISSUED_TICKET_TRANSITIONS: Record<IssuedTicketStatus, readonly IssuedTicketStatus[]> =
  {
    valid: ['used', 'cancelled', 'refunded', 'revoked'],
    used: ['valid'],
    cancelled: ['refunded'],
    refunded: [],
    revoked: [],
  };

export function canTransitionTicket(from: IssuedTicketStatus, to: IssuedTicketStatus): boolean {
  return ISSUED_TICKET_TRANSITIONS[from].includes(to);
}

/** Customer "My tickets" tabs. */
export const MY_TICKET_FILTERS = ['upcoming', 'past', 'used', 'cancelled'] as const;
export type MyTicketFilter = (typeof MY_TICKET_FILTERS)[number];

export const TICKET_REVOCATION_REASON_MAX = 300;
