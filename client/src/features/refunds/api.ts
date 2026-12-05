import type { PaginationMeta, Refund, RefundEligibility, RefundStatus } from '@eventra/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { api, requestEnvelope } from '@/lib/api/api-client';

export const refundKeys = {
  eligibility: (bookingId: string) => ['bookings', bookingId, 'refund-eligibility'] as const,
  forBooking: (bookingId: string) => ['bookings', bookingId, 'refunds'] as const,
  organization: (orgId: string, status: RefundStatus | undefined, page: number) =>
    ['organizations', orgId, 'refunds', status ?? 'all', page] as const,
};

export const refundsApi = {
  eligibility: (bookingId: string, signal?: AbortSignal) =>
    api.get<RefundEligibility>(`/bookings/${bookingId}/refund-eligibility`, { signal }),
  forBooking: (bookingId: string, signal?: AbortSignal) =>
    api.get<Refund[]>(`/bookings/${bookingId}/refunds`, { signal }),
  request: (bookingId: string, note: string | null) =>
    api.post<{ refund: Refund | null }>(`/bookings/${bookingId}/refunds`, { note }),
  listForOrganization: async (
    orgId: string,
    status: RefundStatus | undefined,
    page: number,
    signal?: AbortSignal,
  ) => {
    const body = await requestEnvelope<Refund[]>({
      method: 'GET',
      url: `/organizations/${orgId}/refunds`,
      params: { page, limit: 20, ...(status && { status }) },
      signal,
    });
    return { items: body.data, pagination: body.meta.pagination as PaginationMeta };
  },
  approve: (orgId: string, refundId: string) =>
    api.post<Refund>(`/organizations/${orgId}/refunds/${refundId}/approve`),
  reject: (orgId: string, refundId: string, reason: string) =>
    api.post<Refund>(`/organizations/${orgId}/refunds/${refundId}/reject`, { reason }),
  initiate: (
    orgId: string,
    bookingId: string,
    input: { amount?: number; releaseInventory?: boolean },
  ) => api.post<Refund>(`/organizations/${orgId}/bookings/${bookingId}/refunds`, input),
};

export function useRefundEligibility(bookingId: string, enabled: boolean) {
  return useQuery({
    queryKey: refundKeys.eligibility(bookingId),
    queryFn: ({ signal }) => refundsApi.eligibility(bookingId, signal),
    enabled,
  });
}

export function useBookingRefunds(bookingId: string) {
  return useQuery({
    queryKey: refundKeys.forBooking(bookingId),
    queryFn: ({ signal }) => refundsApi.forBooking(bookingId, signal),
  });
}

export function useOrganizationRefunds(
  orgId: string,
  status: RefundStatus | undefined,
  page: number,
) {
  return useQuery({
    queryKey: refundKeys.organization(orgId, status, page),
    queryFn: ({ signal }) => refundsApi.listForOrganization(orgId, status, page, signal),
    placeholderData: keepPreviousData,
  });
}
