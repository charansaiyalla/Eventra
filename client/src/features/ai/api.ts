import type {
  AdminAiUsage,
  AiUsageSummary,
  EventDescriptionDraft,
  EventDescriptionInput,
  MarketingCopyDraft,
  MarketingCopyInput,
  RecommendedEvent,
  SalesInsights,
  SupportAnswer,
} from '@eventra/shared';
import { useQuery } from '@tanstack/react-query';

import { api } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';

const dayBounds = (from: string, to: string) => ({
  ...(from && { from: new Date(`${from}T00:00:00`).toISOString() }),
  ...(to && { to: new Date(`${to}T23:59:59.999`).toISOString() }),
});

export const aiKeys = {
  orgUsage: (orgId: string) => ['ai', orgId, 'usage'] as const,
  recommendations: (signedIn: boolean) => ['ai', 'recommendations', signedIn] as const,
  adminUsage: ['admin', 'ai-usage'] as const,
};

export const aiApi = {
  orgUsage: (orgId: string, signal?: AbortSignal) =>
    api.get<AiUsageSummary>(`/organizations/${orgId}/ai/usage`, { signal }),
  eventDescription: (orgId: string, input: EventDescriptionInput) =>
    api.post<EventDescriptionDraft>(`/organizations/${orgId}/ai/event-description`, input),
  marketing: (orgId: string, input: MarketingCopyInput) =>
    api.post<MarketingCopyDraft>(`/organizations/${orgId}/ai/marketing`, input),
  insights: (orgId: string, range: { from: string; to: string }, refresh: boolean) =>
    api.post<SalesInsights>(`/organizations/${orgId}/ai/insights`, {
      ...dayBounds(range.from, range.to),
      refresh,
    }),
  recommendations: (signal?: AbortSignal) =>
    api.get<RecommendedEvent[]>('/recommendations', { signal }),
  support: (message: string) => api.post<SupportAnswer>('/support/assistant', { message }),
  adminUsage: (signal?: AbortSignal) => api.get<AdminAiUsage>('/admin/ai-usage', { signal }),
};

export function useOrgAiUsage(orgId: string) {
  return useQuery({
    queryKey: aiKeys.orgUsage(orgId),
    queryFn: ({ signal }) => aiApi.orgUsage(orgId, signal),
    staleTime: 30_000,
  });
}

export function useRecommendations() {
  const signedIn = useAuthStore((s) => s.status === 'authenticated');
  return useQuery({
    queryKey: aiKeys.recommendations(signedIn),
    queryFn: ({ signal }) => aiApi.recommendations(signal),
    staleTime: 5 * 60_000,
  });
}
