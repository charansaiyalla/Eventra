import type { AttendeeFilter, CheckinMethod, CheckinResultCode } from '@eventra/shared';

export const RESULT_LABEL: Record<
  CheckinResultCode,
  { title: string; tone: 'success' | 'warning' | 'danger' }
> = {
  accepted: { title: 'Admit', tone: 'success' },
  already_used: { title: 'Already used', tone: 'danger' },
  invalid: { title: 'Invalid ticket', tone: 'danger' },
  refunded: { title: 'Refunded', tone: 'danger' },
  cancelled: { title: 'Cancelled', tone: 'danger' },
  revoked: { title: 'Revoked', tone: 'danger' },
  wrong_event: { title: 'Wrong event', tone: 'warning' },
  access_denied: { title: 'Access denied', tone: 'danger' },
};

export const METHOD_LABEL: Record<CheckinMethod, string> = {
  camera: 'QR scan',
  manual_entry: 'Typed ID',
  manual: 'Manual',
  reversal: 'Reversal',
};

export const ATTENDEE_FILTER_LABEL: Record<AttendeeFilter, string> = {
  all: 'All',
  checked_in: 'Checked in',
  not_checked_in: 'Not checked in',
  void: 'Void',
};
