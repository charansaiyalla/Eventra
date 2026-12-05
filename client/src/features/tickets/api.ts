import type { TicketStatus, TicketType, TicketTypeInput } from '@eventra/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { eventKeys } from '@/features/events/api';
import { api } from '@/lib/api/api-client';

export const ticketKeys = {
  list: (orgId: string, eventId: string) =>
    ['organizations', orgId, 'events', eventId, 'tickets'] as const,
};

const base = (orgId: string, eventId: string) =>
  `/organizations/${orgId}/events/${eventId}/tickets`;

export const ticketsApi = {
  list: (orgId: string, eventId: string, signal?: AbortSignal) =>
    api.get<TicketType[]>(base(orgId, eventId), { signal }),
  create: (orgId: string, eventId: string, input: TicketTypeInput) =>
    api.post<TicketType>(base(orgId, eventId), input),
  update: (
    orgId: string,
    eventId: string,
    ticketId: string,
    input: Partial<TicketTypeInput> & { expectedVersion?: number },
  ) => api.patch<TicketType>(`${base(orgId, eventId)}/${ticketId}`, input),
  setStatus: (orgId: string, eventId: string, ticketId: string, status: TicketStatus) =>
    api.post<TicketType>(`${base(orgId, eventId)}/${ticketId}/status`, { status }),
  reorder: (orgId: string, eventId: string, ids: string[]) =>
    api.put<TicketType[]>(`${base(orgId, eventId)}/order`, { ids }),
  remove: (orgId: string, eventId: string, ticketId: string) =>
    api.delete<null>(`${base(orgId, eventId)}/${ticketId}`),
};

export function useTicketTypes(orgId: string, eventId: string) {
  return useQuery({
    queryKey: ticketKeys.list(orgId, eventId),
    queryFn: ({ signal }) => ticketsApi.list(orgId, eventId, signal),
  });
}

/** Ticket changes affect the event's readiness and pricing too. */
export function useRefreshTickets(orgId: string, eventId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ticketKeys.list(orgId, eventId) }),
      queryClient.invalidateQueries({ queryKey: eventKeys.readiness(orgId, eventId) }),
      queryClient.invalidateQueries({ queryKey: eventKeys.detail(orgId, eventId) }),
    ]);
}
