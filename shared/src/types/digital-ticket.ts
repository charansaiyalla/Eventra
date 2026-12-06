import type { IssuedTicketStatus } from '../constants/digital-tickets.js';

/** A ticket as its owner sees it. Snapshots never change after issue. */
export interface IssuedTicket {
  id: string;
  /** Human-readable, unique (e.g. TKT-7KQ2M9XH4P). Not a credential. */
  ticketId: string;
  /** 1-based position within the booking. */
  sequence: number;
  status: IssuedTicketStatus;
  bookingId: string;
  bookingReference: string;
  ticketTypeId: string;
  ticketName: string;
  price: number;
  currency: string;
  holderName: string;
  event: {
    id: string;
    slug: string;
    title: string;
    startsAt: string | null;
    endsAt: string | null;
    timezone: string;
    venueName: string | null;
    address: string | null;
    online: boolean;
  };
  issuedAt: string;
  checkedInAt: string | null;
  cancelledAt: string | null;
  revokedAt: string | null;
  revocationReason: string | null;
}

/** What the ticket page renders as the scannable code. Only for valid tickets. */
export interface TicketQrPresentation {
  ticketId: string;
  /** SVG data URL encoding the opaque credential. */
  qrDataUrl: string;
  generatedAt: string;
}

export interface TicketStatusView {
  ticketId: string;
  status: IssuedTicketStatus;
  checkedInAt: string | null;
}

/** Organizer view (attendee lists, revocation). */
export interface OrganizerIssuedTicket {
  id: string;
  ticketId: string;
  status: IssuedTicketStatus;
  eventId: string;
  bookingId: string;
  bookingReference: string;
  ticketName: string;
  holderName: string;
  holderEmail: string;
  price: number;
  currency: string;
  issuedAt: string;
  checkedInAt: string | null;
  checkedInBy: string | null;
  revokedAt: string | null;
  revocationReason: string | null;
}
