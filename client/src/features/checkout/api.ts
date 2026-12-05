import type {
  Booking,
  CheckoutQuote,
  CreateReservationInput,
  PaginationMeta,
  ReservationGroup,
} from '@eventra/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { api, requestEnvelope } from '@/lib/api/api-client';

export const checkoutKeys = {
  reservation: (groupId: string) => ['reservations', groupId] as const,
  quote: (groupId: string, couponCode: string | null) =>
    ['checkout', 'quote', groupId, couponCode] as const,
  booking: (bookingId: string) => ['bookings', bookingId] as const,
  bookings: (page: number) => ['bookings', 'list', page] as const,
};

export const bookingsApi = {
  quote: (groupId: string, couponCode: string | null) =>
    api.post<CheckoutQuote>('/checkout/quote', { groupId, ...(couponCode && { couponCode }) }),
  create: (input: { groupId: string; couponCode: string | null }, idempotencyKey: string) =>
    api.post<Booking>(
      '/bookings',
      {
        groupId: input.groupId,
        acceptTerms: true,
        ...(input.couponCode && { couponCode: input.couponCode }),
      },
      { headers: { 'Idempotency-Key': idempotencyKey } },
    ),
  get: (bookingId: string, signal?: AbortSignal) =>
    api.get<Booking>(`/bookings/${bookingId}`, { signal }),
  list: async (page: number, signal?: AbortSignal) => {
    const body = await requestEnvelope<Booking[]>({
      method: 'GET',
      url: '/bookings',
      params: { page, limit: 10 },
      signal,
    });
    return { items: body.data, pagination: body.meta.pagination as PaginationMeta };
  },
  cancel: (bookingId: string) => api.post<Booking>(`/bookings/${bookingId}/cancel`),
};

/** Totals come from the server; the client never computes what is charged. */
export function useCheckoutQuote(groupId: string, couponCode: string | null, enabled: boolean) {
  return useQuery({
    queryKey: checkoutKeys.quote(groupId, couponCode),
    queryFn: () => bookingsApi.quote(groupId, couponCode),
    enabled,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function useBooking(bookingId: string) {
  return useQuery({
    queryKey: checkoutKeys.booking(bookingId),
    queryFn: ({ signal }) => bookingsApi.get(bookingId, signal),
    // While a payment is being verified, keep asking the server (it is authoritative).
    refetchInterval: (query) => (query.state.data?.paymentStatus === 'pending' ? 3_000 : false),
  });
}

export function useBookings(page: number) {
  return useQuery({
    queryKey: checkoutKeys.bookings(page),
    queryFn: ({ signal }) => bookingsApi.list(page, signal),
    placeholderData: keepPreviousData,
  });
}

export const reservationsApi = {
  /** The idempotency key makes a retried click return the same hold instead of a second one. */
  create: (input: CreateReservationInput, idempotencyKey: string) =>
    api.post<ReservationGroup>('/reservations', input, {
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  get: (groupId: string, signal?: AbortSignal) =>
    api.get<ReservationGroup>(`/reservations/${groupId}`, { signal }),
  cancel: (groupId: string) => api.post<ReservationGroup>(`/reservations/${groupId}/cancel`),
};

export function useReservation(groupId: string) {
  return useQuery({
    queryKey: checkoutKeys.reservation(groupId),
    queryFn: ({ signal }) => reservationsApi.get(groupId, signal),
  });
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID().replace(/-/g, '');
}
