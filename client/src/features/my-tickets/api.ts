import type {
  IssuedTicket,
  MyTicketFilter,
  PaginationMeta,
  TicketQrPresentation,
} from '@eventra/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { api, requestEnvelope } from '@/lib/api/api-client';
import { downloadAuthenticated } from '@/lib/download';

export const myTicketKeys = {
  all: ['me', 'tickets'] as const,
  list: (filter: MyTicketFilter, page: number) => ['me', 'tickets', 'list', filter, page] as const,
  detail: (ref: string) => ['me', 'tickets', 'detail', ref] as const,
  qr: (ref: string) => ['me', 'tickets', 'qr', ref] as const,
  booking: (bookingId: string) => ['me', 'tickets', 'booking', bookingId] as const,
};

export const myTicketsApi = {
  list: async (filter: MyTicketFilter, page: number, signal?: AbortSignal) => {
    const body = await requestEnvelope<IssuedTicket[]>({
      method: 'GET',
      url: '/tickets',
      params: { filter, page, limit: 12 },
      signal,
    });
    return { items: body.data, pagination: body.meta.pagination as PaginationMeta };
  },
  get: (ref: string, signal?: AbortSignal) =>
    api.get<IssuedTicket>(`/tickets/${encodeURIComponent(ref)}`, { signal }),
  qr: (ref: string, signal?: AbortSignal) =>
    api.get<TicketQrPresentation>(`/tickets/${encodeURIComponent(ref)}/qr`, { signal }),
  regenerateQr: (ref: string) =>
    api.post<TicketQrPresentation>(`/tickets/${encodeURIComponent(ref)}/qr/regenerate`),
  forBooking: (bookingId: string, signal?: AbortSignal) =>
    api.get<IssuedTicket[]>(`/bookings/${bookingId}/tickets`, { signal }),
  downloadTicket: (ticket: Pick<IssuedTicket, 'ticketId'>) =>
    downloadAuthenticated(
      `/tickets/${encodeURIComponent(ticket.ticketId)}/pdf`,
      `eventra-${ticket.ticketId}.pdf`,
    ),
  downloadBooking: (bookingId: string, reference: string) =>
    downloadAuthenticated(`/bookings/${bookingId}/tickets.pdf`, `eventra-${reference}.pdf`),
};

export function useMyTickets(filter: MyTicketFilter, page: number) {
  return useQuery({
    queryKey: myTicketKeys.list(filter, page),
    queryFn: ({ signal }) => myTicketsApi.list(filter, page, signal),
    placeholderData: keepPreviousData,
  });
}

export function useMyTicket(ref: string) {
  return useQuery({
    queryKey: myTicketKeys.detail(ref),
    queryFn: ({ signal }) => myTicketsApi.get(ref, signal),
    enabled: ref.length > 0,
  });
}

/** Only valid tickets have a code; refreshed when the window regains focus. */
export function useTicketQr(ref: string, enabled: boolean) {
  return useQuery({
    queryKey: myTicketKeys.qr(ref),
    queryFn: ({ signal }) => myTicketsApi.qr(ref, signal),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useBookingTickets(bookingId: string, enabled: boolean) {
  return useQuery({
    queryKey: myTicketKeys.booking(bookingId),
    queryFn: ({ signal }) => myTicketsApi.forBooking(bookingId, signal),
    enabled,
  });
}
