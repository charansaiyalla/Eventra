import type { PaginationMeta, Venue, VenueInput } from '@eventra/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { api, requestEnvelope } from '@/lib/api/api-client';

export const venueKeys = {
  all: (orgId: string) => ['organizations', orgId, 'venues'] as const,
  list: (orgId: string, active?: boolean) =>
    ['organizations', orgId, 'venues', { active }] as const,
};

const base = (orgId: string) => `/organizations/${orgId}/venues`;

export const venuesApi = {
  list: async (orgId: string, params: { active?: boolean } = {}, signal?: AbortSignal) => {
    const body = await requestEnvelope<Venue[]>({
      method: 'GET',
      url: base(orgId),
      params: { limit: 100, ...params },
      signal,
    });
    return { items: body.data, pagination: body.meta.pagination as PaginationMeta };
  },
  create: (orgId: string, input: VenueInput) => api.post<Venue>(base(orgId), input),
  update: (orgId: string, venueId: string, input: Partial<VenueInput>) =>
    api.patch<Venue>(`${base(orgId)}/${venueId}`, input),
  setActive: (orgId: string, venueId: string, isActive: boolean) =>
    api.post<Venue>(`${base(orgId)}/${venueId}/status`, { isActive }),
  remove: (orgId: string, venueId: string) => api.delete<null>(`${base(orgId)}/${venueId}`),
};

export function useVenues(orgId: string, active?: boolean) {
  return useQuery({
    queryKey: venueKeys.list(orgId, active),
    queryFn: ({ signal }) => venuesApi.list(orgId, active === undefined ? {} : { active }, signal),
  });
}

export function useRefreshVenues(orgId: string) {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: venueKeys.all(orgId) });
}

export const FACILITY_LABELS: Record<string, string> = {
  parking: 'Parking',
  wheelchair_access: 'Wheelchair access',
  restrooms: 'Restrooms',
  food_court: 'Food court',
  bar: 'Bar',
  air_conditioning: 'Air conditioning',
  wifi: 'Wi-Fi',
  cloakroom: 'Cloakroom',
  first_aid: 'First aid',
  seating: 'Seating',
  stage: 'Stage',
  sound_system: 'Sound system',
  outdoor: 'Outdoor',
  family_friendly: 'Family friendly',
};
