import type {
  DiscoveryFilters,
  MarketplaceCity,
  MarketplaceHome,
  OrganizerProfile,
  PaginationMeta,
  PublicEventDetail,
  PublicEventSummary,
} from '@eventra/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { api, requestEnvelope } from '@/lib/api/api-client';

export const marketplaceKeys = {
  home: ['marketplace', 'home'] as const,
  upcoming: (params: UpcomingParams) => ['marketplace', 'upcoming', params] as const,
  cities: ['marketplace', 'cities'] as const,
  search: (filters: DiscoveryFilters) => ['events', 'search', filters] as const,
  detail: (slug: string) => ['events', 'detail', slug] as const,
  organizer: (slug: string) => ['organizers', slug] as const,
};

export interface UpcomingParams {
  city?: string;
  category?: string;
  limit?: number;
}

export const marketplaceApi = {
  home: (signal?: AbortSignal) => api.get<MarketplaceHome>('/marketplace/home', { signal }),
  upcoming: (params: UpcomingParams, signal?: AbortSignal) =>
    api.get<PublicEventSummary[]>('/marketplace/events/upcoming', { params, signal }),
  cities: (signal?: AbortSignal) => api.get<MarketplaceCity[]>('/marketplace/cities', { signal }),
  search: async (filters: DiscoveryFilters, signal?: AbortSignal) => {
    const body = await requestEnvelope<PublicEventSummary[]>({
      method: 'GET',
      url: '/events',
      params: filters,
      signal,
    });
    return { items: body.data, pagination: body.meta.pagination as PaginationMeta };
  },
  detail: (slug: string, signal?: AbortSignal) =>
    api.get<PublicEventDetail>(`/events/${slug}`, { signal }),
  organizer: (slug: string, signal?: AbortSignal) =>
    api.get<OrganizerProfile>(`/organizers/${slug}`, { params: { limit: 24 }, signal }),
};

export function useEventSearch(filters: DiscoveryFilters) {
  return useQuery({
    queryKey: marketplaceKeys.search(filters),
    queryFn: ({ signal }) => marketplaceApi.search(filters, signal),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function usePublicEvent(slug: string) {
  return useQuery({
    queryKey: marketplaceKeys.detail(slug),
    queryFn: ({ signal }) => marketplaceApi.detail(slug, signal),
  });
}

export function useOrganizerProfile(slug: string) {
  return useQuery({
    queryKey: marketplaceKeys.organizer(slug),
    queryFn: ({ signal }) => marketplaceApi.organizer(slug, signal),
  });
}

export function useMarketplaceHome() {
  return useQuery({
    queryKey: marketplaceKeys.home,
    queryFn: ({ signal }) => marketplaceApi.home(signal),
    staleTime: 60_000,
  });
}

export function useUpcomingEvents(params: UpcomingParams) {
  return useQuery({
    queryKey: marketplaceKeys.upcoming(params),
    queryFn: ({ signal }) => marketplaceApi.upcoming(params, signal),
    staleTime: 60_000,
  });
}

export function useMarketplaceCities() {
  return useQuery({
    queryKey: marketplaceKeys.cities,
    queryFn: ({ signal }) => marketplaceApi.cities(signal),
    staleTime: 5 * 60_000,
  });
}
