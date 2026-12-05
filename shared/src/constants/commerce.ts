/** Reservation lifecycle: active -> confirmed | expired | cancelled (all terminal). */
export const RESERVATION_STATUSES = ['active', 'confirmed', 'expired', 'cancelled'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/** Ticket types per reservation group (one checkout). */
export const MAX_RESERVATION_ITEMS = 5;
