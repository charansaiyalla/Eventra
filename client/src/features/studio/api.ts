import type {
  BookingStatus,
  CheckinOverviewEvent,
  FinanceSummary,
  LedgerEntry,
  PaginationMeta,
  PaymentStatus,
  StudioBookingDetail,
  StudioBookingRow,
  StudioDashboard,
  StudioEventSummary,
} from '@eventra/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { api, requestEnvelope } from '@/lib/api/api-client';
import { downloadAuthenticated } from '@/lib/download';

export interface StudioBookingQuery {
  q: string;
  status: BookingStatus | '';
  paymentStatus: PaymentStatus | '';
  eventId: string;
  page: number;
}

export interface FinanceRangeQuery {
  /** YYYY-MM-DD (inclusive), empty = default 30 days. */
  from: string;
  to: string;
  eventId: string;
}

/** Inclusive day range → ISO bounds (local midnight to end of day). */
function rangeParams(r: FinanceRangeQuery) {
  return {
    ...(r.from && { from: new Date(`${r.from}T00:00:00`).toISOString() }),
    ...(r.to && { to: new Date(`${r.to}T23:59:59.999`).toISOString() }),
    ...(r.eventId && { eventId: r.eventId }),
  };
}

export const studioKeys = {
  dashboard: (orgId: string) => ['studio', orgId, 'dashboard'] as const,
  eventSummary: (orgId: string, eventId: string) => ['studio', orgId, 'event', eventId] as const,
  checkinOverview: (orgId: string) => ['studio', orgId, 'checkin-overview'] as const,
  bookings: (orgId: string, q: StudioBookingQuery) => ['studio', orgId, 'bookings', q] as const,
  booking: (orgId: string, id: string) => ['studio', orgId, 'booking', id] as const,
  finance: (orgId: string, r: FinanceRangeQuery) => ['studio', orgId, 'finance', r] as const,
  ledger: (orgId: string, r: FinanceRangeQuery, page: number) =>
    ['studio', orgId, 'ledger', r, page] as const,
};

export const studioApi = {
  dashboard: (orgId: string, signal?: AbortSignal) =>
    api.get<StudioDashboard>(`/organizations/${orgId}/studio/dashboard`, { signal }),
  eventSummary: (orgId: string, eventId: string, signal?: AbortSignal) =>
    api.get<StudioEventSummary>(`/organizations/${orgId}/studio/events/${eventId}/summary`, {
      signal,
    }),
  checkinOverview: (orgId: string, signal?: AbortSignal) =>
    api.get<CheckinOverviewEvent[]>(`/organizations/${orgId}/studio/checkin-overview`, { signal }),
  bookings: async (orgId: string, q: StudioBookingQuery, signal?: AbortSignal) => {
    const body = await requestEnvelope<StudioBookingRow[]>({
      method: 'GET',
      url: `/organizations/${orgId}/bookings`,
      params: {
        page: q.page,
        limit: 25,
        ...(q.q.trim() && { q: q.q.trim() }),
        ...(q.status && { status: q.status }),
        ...(q.paymentStatus && { paymentStatus: q.paymentStatus }),
        ...(q.eventId && { eventId: q.eventId }),
      },
      signal,
    });
    return { items: body.data, pagination: body.meta.pagination as PaginationMeta };
  },
  booking: (orgId: string, id: string, signal?: AbortSignal) =>
    api.get<StudioBookingDetail>(`/organizations/${orgId}/bookings/${id}`, { signal }),
  finance: (orgId: string, r: FinanceRangeQuery, signal?: AbortSignal) =>
    api.get<FinanceSummary>(`/organizations/${orgId}/finance/summary`, {
      params: rangeParams(r),
      signal,
    }),
  ledger: async (orgId: string, r: FinanceRangeQuery, page: number, signal?: AbortSignal) => {
    const body = await requestEnvelope<LedgerEntry[]>({
      method: 'GET',
      url: `/organizations/${orgId}/finance/ledger`,
      params: { ...rangeParams(r), page, limit: 25 },
      signal,
    });
    return { items: body.data, pagination: body.meta.pagination as PaginationMeta };
  },
  exportLedger: (orgId: string, r: FinanceRangeQuery) => {
    const params = new URLSearchParams(rangeParams(r)).toString();
    return downloadAuthenticated(
      `/organizations/${orgId}/finance/ledger.csv${params ? `?${params}` : ''}`,
      `eventra-ledger${r.from ? `-${r.from}` : ''}${r.to ? `-to-${r.to}` : ''}.csv`,
    );
  },
};

export function useStudioDashboard(orgId: string) {
  return useQuery({
    queryKey: studioKeys.dashboard(orgId),
    queryFn: ({ signal }) => studioApi.dashboard(orgId, signal),
  });
}

export function useEventSummary(orgId: string, eventId: string, enabled = true) {
  return useQuery({
    queryKey: studioKeys.eventSummary(orgId, eventId),
    queryFn: ({ signal }) => studioApi.eventSummary(orgId, eventId, signal),
    enabled,
  });
}

export function useCheckinOverview(orgId: string) {
  return useQuery({
    queryKey: studioKeys.checkinOverview(orgId),
    queryFn: ({ signal }) => studioApi.checkinOverview(orgId, signal),
  });
}

export function useStudioBookings(orgId: string, q: StudioBookingQuery) {
  return useQuery({
    queryKey: studioKeys.bookings(orgId, q),
    queryFn: ({ signal }) => studioApi.bookings(orgId, q, signal),
    placeholderData: keepPreviousData,
  });
}

export function useStudioBooking(orgId: string, id: string) {
  return useQuery({
    queryKey: studioKeys.booking(orgId, id),
    queryFn: ({ signal }) => studioApi.booking(orgId, id, signal),
  });
}

export function useFinance(orgId: string, r: FinanceRangeQuery, enabled = true) {
  return useQuery({
    queryKey: studioKeys.finance(orgId, r),
    queryFn: ({ signal }) => studioApi.finance(orgId, r, signal),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useLedger(orgId: string, r: FinanceRangeQuery, page: number, enabled = true) {
  return useQuery({
    queryKey: studioKeys.ledger(orgId, r, page),
    queryFn: ({ signal }) => studioApi.ledger(orgId, r, page, signal),
    enabled,
    placeholderData: keepPreviousData,
  });
}
