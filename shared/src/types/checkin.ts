import type { AttendeeFilter, CheckinMethod, CheckinResultCode } from '../constants/checkin.js';
import type { IssuedTicketStatus } from '../constants/digital-tickets.js';

export interface CheckinAttendee {
  ticketId: string;
  holderName: string;
  ticketName: string;
  bookingReference: string;
  status: IssuedTicketStatus;
  checkedInAt: string | null;
  checkedInByName: string | null;
}

/** What the scanner shows. `attendee` is null when the code matched nothing usable. */
export interface CheckinResult {
  result: CheckinResultCode;
  accepted: boolean;
  message: string;
  attendee: CheckinAttendee | null;
  /** For wrong_event: the event the ticket belongs to (same organization only). */
  ticketEventTitle?: string | null;
  scannedAt: string;
}

export interface CheckinStats {
  eventId: string;
  /** Tickets that can or did admit (valid + used). */
  admissible: number;
  checkedIn: number;
  remaining: number;
  voided: number;
  rejectedScans: number;
  lastHourCheckIns: number;
  byTicketType: { ticketTypeId: string; name: string; checkedIn: number; admissible: number }[];
}

export interface CheckinLogEntry {
  id: string;
  ticketId: string | null;
  holderName: string | null;
  result: CheckinResultCode;
  method: CheckinMethod;
  staffName: string | null;
  reason: string | null;
  createdAt: string;
}

export interface AttendeeRow {
  ticketId: string;
  holderName: string;
  holderEmail: string;
  ticketTypeId: string;
  ticketName: string;
  bookingId: string;
  bookingReference: string;
  status: IssuedTicketStatus;
  checkedInAt: string | null;
  checkedInByName: string | null;
}

export interface AttendeeDetail extends AttendeeRow {
  issuedAt: string;
  price: number;
  currency: string;
  revocationReason: string | null;
  history: CheckinLogEntry[];
}

export interface AttendeeQuery {
  q?: string;
  filter?: AttendeeFilter;
  ticketTypeId?: string;
  page?: number;
  limit?: number;
}
