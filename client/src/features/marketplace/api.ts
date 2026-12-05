import type { MarketplaceCity, MarketplaceHome, PublicEventSummary } from '@eventra/shared';
import { useQuery } from '@tanstack/react-query';

import { api } from '@/lib/api/api-client';

export const marketplaceKeys = {
  home: ['marketplace', 'home'] as const,
  upcoming: (params: UpcomingParams) => ['marketplace', 'upcoming', params] as const,
  cities: ['marketplace', 'cities'] as const,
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
};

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
