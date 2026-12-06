import type {
  AvatarUploadSignature,
  EventInput,
  EventStatus,
  OrganizerEvent,
  OrganizerEventSummary,
  PaginationMeta,
  PublishReadiness,
} from '@eventra/shared';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';

import { api, requestEnvelope } from '@/lib/api/api-client';

export const eventKeys = {
  list: (orgId: string, params: EventListParams) =>
    ['organizations', orgId, 'events', 'list', params] as const,
  all: (orgId: string) => ['organizations', orgId, 'events'] as const,
  detail: (orgId: string, eventId: string) => ['organizations', orgId, 'events', eventId] as const,
  readiness: (orgId: string, eventId: string) =>
    ['organizations', orgId, 'events', eventId, 'readiness'] as const,
};

export interface EventListParams {
  status?: EventStatus;
  q?: string;
  page: number;
}

const base = (orgId: string) => `/organizations/${orgId}/events`;

export const eventsApi = {
  /** Ask Eventra to review the event (when pre-publish moderation is on). */
  submitReview: (orgId: string, eventId: string) =>
    api.post<{ reviewStatus: string }>(`/organizations/${orgId}/events/${eventId}/submit-review`),
  list: async (orgId: string, params: EventListParams, signal?: AbortSignal) => {
    const body = await requestEnvelope<OrganizerEventSummary[]>({
      method: 'GET',
      url: base(orgId),
      params: { ...params, limit: 20 },
      signal,
    });
    return { items: body.data, pagination: body.meta.pagination as PaginationMeta };
  },
  get: (orgId: string, eventId: string, signal?: AbortSignal) =>
    api.get<OrganizerEvent>(`${base(orgId)}/${eventId}`, { signal }),
  readiness: (orgId: string, eventId: string, signal?: AbortSignal) =>
    api.get<PublishReadiness>(`${base(orgId)}/${eventId}/readiness`, { signal }),
  create: (orgId: string, input: EventInput & { title: string }) =>
    api.post<OrganizerEvent>(base(orgId), input),
  update: (orgId: string, eventId: string, input: EventInput & { expectedVersion?: number }) =>
    api.patch<OrganizerEvent>(`${base(orgId)}/${eventId}`, input),
  remove: (orgId: string, eventId: string) => api.delete<null>(`${base(orgId)}/${eventId}`),
  publish: (orgId: string, eventId: string, expectedVersion?: number) =>
    api.post<OrganizerEvent>(`${base(orgId)}/${eventId}/publish`, { expectedVersion }),
  unpublish: (orgId: string, eventId: string) =>
    api.post<OrganizerEvent>(`${base(orgId)}/${eventId}/unpublish`),
  cancel: (orgId: string, eventId: string, reason: string) =>
    api.post<OrganizerEvent>(`${base(orgId)}/${eventId}/cancel`, { reason }),
  archive: (orgId: string, eventId: string) =>
    api.post<OrganizerEvent>(`${base(orgId)}/${eventId}/archive`),
  mediaSignature: (orgId: string, eventId: string, kind: 'cover' | 'gallery') =>
    api.post<AvatarUploadSignature>(`${base(orgId)}/${eventId}/media/upload-signature`, { kind }),
  setCover: (orgId: string, eventId: string, publicId: string, alt?: string | null) =>
    api.put<OrganizerEvent>(`${base(orgId)}/${eventId}/media/cover`, { publicId, alt }),
  removeCover: (orgId: string, eventId: string) =>
    api.delete<OrganizerEvent>(`${base(orgId)}/${eventId}/media/cover`),
  addGalleryImage: (orgId: string, eventId: string, publicId: string) =>
    api.post<OrganizerEvent>(`${base(orgId)}/${eventId}/media/gallery`, { publicId }),
  removeGalleryImage: (orgId: string, eventId: string, imageId: string) =>
    api.delete<OrganizerEvent>(`${base(orgId)}/${eventId}/media/gallery/${imageId}`),
  reorderGallery: (orgId: string, eventId: string, ids: string[]) =>
    api.put<OrganizerEvent>(`${base(orgId)}/${eventId}/media/gallery/order`, { ids }),
  setImageAlt: (orgId: string, eventId: string, imageId: string, alt: string) =>
    api.patch<OrganizerEvent>(`${base(orgId)}/${eventId}/media/images/${imageId}`, { alt }),
  duplicate: (orgId: string, eventId: string) =>
    api.post<OrganizerEvent>(`${base(orgId)}/${eventId}/duplicate`),
};

export function useEventList(orgId: string, params: EventListParams) {
  return useQuery({
    queryKey: eventKeys.list(orgId, params),
    queryFn: ({ signal }) => eventsApi.list(orgId, params, signal),
    placeholderData: keepPreviousData,
  });
}

export function useOrganizerEvent(orgId: string, eventId: string | undefined) {
  return useQuery({
    queryKey: eventKeys.detail(orgId, eventId ?? 'new'),
    queryFn: ({ signal }) => eventsApi.get(orgId, eventId!, signal),
    enabled: Boolean(eventId),
  });
}

export function useEventReadiness(orgId: string, eventId: string | undefined) {
  return useQuery({
    queryKey: eventKeys.readiness(orgId, eventId ?? 'new'),
    queryFn: ({ signal }) => eventsApi.readiness(orgId, eventId!, signal),
    enabled: Boolean(eventId),
  });
}

/** Puts a fresh event into the cache and refreshes lists / readiness. */
export function useApplyEvent(orgId: string) {
  const queryClient = useQueryClient();
  return (event: OrganizerEvent) => {
    queryClient.setQueryData(eventKeys.detail(orgId, event.id), event);
    void queryClient.invalidateQueries({ queryKey: [...eventKeys.all(orgId), 'list'] });
    void queryClient.invalidateQueries({ queryKey: eventKeys.readiness(orgId, event.id) });
  };
}
