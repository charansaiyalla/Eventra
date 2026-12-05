import type { CreateReservationInput, ReservationGroup } from '@eventra/shared';
import { useQuery } from '@tanstack/react-query';

import { api } from '@/lib/api/api-client';

export const checkoutKeys = {
  reservation: (groupId: string) => ['reservations', groupId] as const,
};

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
