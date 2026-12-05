import type { ReservationStatus } from '../constants/commerce.js';

export interface ReservationItem {
  reservationId: string;
  reference: string;
  ticketTypeId: string;
  ticketName: string;
  quantity: number;
  /** Paise, snapshotted when reserved. */
  unitPrice: number;
  totalAmount: number;
  status: ReservationStatus;
}

/** One checkout's hold: one reservation per ticket type, sharing an expiry. */
export interface ReservationGroup {
  groupId: string;
  status: ReservationStatus;
  expiresAt: string;
  /** Server clock when the response was produced (for countdown offsets). */
  serverTime: string;
  currency: string;
  totalAmount: number;
  items: ReservationItem[];
  event: {
    id: string;
    slug: string;
    title: string;
    startsAt: string;
    timezone: string;
    venueName: string | null;
    city: string | null;
    coverImageUrl: string | null;
  };
  bookingId: string | null;
}

export interface CreateReservationInput {
  items: { ticketTypeId: string; quantity: number }[];
}
