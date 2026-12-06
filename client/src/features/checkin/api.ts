import type {
  AttendeeDetail,
  AttendeeFilter,
  AttendeeRow,
  CheckinLogEntry,
  CheckinResult,
  CheckinStats,
  PaginationMeta,
} from '@eventra/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { api, requestEnvelope } from '@/lib/api/api-client';

const base = (orgId: string, eventId: string) =>
  `/organizations/${orgId}/events/${eventId}/checkin`;

export interface AttendeeListQuery {
  q: string;
  filter: AttendeeFilter;
  ticketTypeId: string;
  page: number;
}

export const checkinKeys = {
  all: (orgId: string, eventId: string) => ['checkin', orgId, eventId] as const,
  stats: (orgId: string, eventId: string) => ['checkin', orgId, eventId, 'stats'] as const,
  logs: (orgId: string, eventId: string) => ['checkin', orgId, eventId, 'logs'] as const,
  attendees: (orgId: string, eventId: string, q: AttendeeListQuery) =>
    ['checkin', orgId, eventId, 'attendees', q] as const,
  attendee: (orgId: string, eventId: string, ticketId: string) =>
    ['checkin', orgId, eventId, 'attendee', ticketId] as const,
};

export const checkinApi = {
  scan: (orgId: string, eventId: string, code: string, method: 'camera' | 'manual_entry') =>
    api.post<CheckinResult>(`${base(orgId, eventId)}/scan`, { code, method }),
  stats: (orgId: string, eventId: string, signal?: AbortSignal) =>
    api.get<CheckinStats>(`${base(orgId, eventId)}/stats`, { signal }),
  logs: (orgId: string, eventId: string, signal?: AbortSignal) =>
    api.get<CheckinLogEntry[]>(`${base(orgId, eventId)}/logs`, {
      params: { limit: 10 },
      signal,
    }),
  attendees: async (orgId: string, eventId: string, q: AttendeeListQuery, signal?: AbortSignal) => {
    const body = await requestEnvelope<AttendeeRow[]>({
      method: 'GET',
      url: `${base(orgId, eventId)}/attendees`,
      params: {
        page: q.page,
        limit: 25,
        filter: q.filter,
        ...(q.q.trim() && { q: q.q.trim() }),
        ...(q.ticketTypeId && { ticketTypeId: q.ticketTypeId }),
      },
      signal,
    });
    return { items: body.data, pagination: body.meta.pagination as PaginationMeta };
  },
  attendee: (orgId: string, eventId: string, ticketId: string, signal?: AbortSignal) =>
    api.get<AttendeeDetail>(`${base(orgId, eventId)}/attendees/${ticketId}`, { signal }),
  manualCheckIn: (orgId: string, eventId: string, ticketId: string) =>
    api.post<CheckinResult>(`${base(orgId, eventId)}/attendees/${ticketId}/check-in`),
  reverse: (orgId: string, eventId: string, ticketId: string, reason: string) =>
    api.post<AttendeeDetail>(`${base(orgId, eventId)}/attendees/${ticketId}/reverse`, {
      reason,
    }),
};

export function useCheckinStats(orgId: string, eventId: string) {
  return useQuery({
    queryKey: checkinKeys.stats(orgId, eventId),
    queryFn: ({ signal }) => checkinApi.stats(orgId, eventId, signal),
    refetchInterval: 15_000,
  });
}

export function useCheckinLogs(orgId: string, eventId: string) {
  return useQuery({
    queryKey: checkinKeys.logs(orgId, eventId),
    queryFn: ({ signal }) => checkinApi.logs(orgId, eventId, signal),
    refetchInterval: 15_000,
  });
}

export function useAttendees(orgId: string, eventId: string, q: AttendeeListQuery) {
  return useQuery({
    queryKey: checkinKeys.attendees(orgId, eventId, q),
    queryFn: ({ signal }) => checkinApi.attendees(orgId, eventId, q, signal),
    placeholderData: keepPreviousData,
  });
}

export function useAttendee(orgId: string, eventId: string, ticketId: string | null) {
  return useQuery({
    queryKey: checkinKeys.attendee(orgId, eventId, ticketId ?? ''),
    queryFn: ({ signal }) => checkinApi.attendee(orgId, eventId, ticketId!, signal),
    enabled: Boolean(ticketId),
  });
}
