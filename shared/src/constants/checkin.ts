/** Outcome of verifying a scanned or typed ticket. Only `accepted` admits. */
export const CHECKIN_RESULTS = [
  'accepted',
  'already_used',
  'invalid',
  'refunded',
  'cancelled',
  'revoked',
  'wrong_event',
  'access_denied',
] as const;
export type CheckinResultCode = (typeof CHECKIN_RESULTS)[number];

/** camera: QR scanned; manual_entry: ticket ID typed at the door; manual: attendee list; reversal: undo. */
export const CHECKIN_METHODS = ['camera', 'manual_entry', 'manual', 'reversal'] as const;
export type CheckinMethod = (typeof CHECKIN_METHODS)[number];

export const ATTENDEE_FILTERS = ['all', 'checked_in', 'not_checked_in', 'void'] as const;
export type AttendeeFilter = (typeof ATTENDEE_FILTERS)[number];

export const CHECKIN_REVERSAL_REASON_MAX = 300;
