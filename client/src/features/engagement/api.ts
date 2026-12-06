import type {
  AppNotification,
  Campaign,
  CampaignInput,
  CampaignPreview,
  CouponPerformance,
  EventAnalytics,
  MyReviewState,
  NotificationPreferences,
  PaginationMeta,
  ReportDescriptor,
  ReportType,
  Review,
  ReviewReportReason,
  ReviewSummary,
} from '@eventra/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { api, requestEnvelope } from '@/lib/api/api-client';
import { downloadAuthenticated } from '@/lib/download';
import { useAuthStore } from '@/stores/auth-store';

export interface ReviewInput {
  rating: number;
  title: string | null;
  body: string;
}

export const engagementKeys = {
  notifications: (unread: boolean, page: number) => ['me', 'notifications', unread, page] as const,
  notificationsAll: ['me', 'notifications'] as const,
  unread: ['me', 'notifications', 'unread-count'] as const,
  preferences: ['me', 'notification-preferences'] as const,
  reviews: (slug: string, page: number) => ['reviews', slug, 'list', page] as const,
  reviewsAll: (slug: string) => ['reviews', slug, 'list'] as const,
  myReview: (slug: string) => ['reviews', slug, 'me'] as const,
  analytics: (orgId: string, from: string, to: string) => ['analytics', orgId, from, to] as const,
  coupons: (orgId: string) => ['marketing', orgId, 'coupons'] as const,
  campaigns: (orgId: string) => ['marketing', orgId, 'campaigns'] as const,
  reports: (orgId: string) => ['reports', orgId] as const,
};

const dayBounds = (from: string, to: string) => ({
  ...(from && { from: new Date(`${from}T00:00:00`).toISOString() }),
  ...(to && { to: new Date(`${to}T23:59:59.999`).toISOString() }),
});

/** A random, per-browser id for de-duplicating page views (no cookie, no personal data). */
function visitorId(): string | undefined {
  try {
    const key = 'eventra.visitor';
    let id = localStorage.getItem(key);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return undefined;
  }
}

export const engagementApi = {
  // Notifications
  notifications: async (unread: boolean, page: number, signal?: AbortSignal) => {
    const body = await requestEnvelope<AppNotification[]>({
      method: 'GET',
      url: '/notifications',
      params: { page, limit: 20, ...(unread && { unread: 'true' }) },
      signal,
    });
    return { items: body.data, pagination: body.meta.pagination as PaginationMeta };
  },
  unreadCount: (signal?: AbortSignal) =>
    api.get<{ count: number }>('/notifications/unread-count', { signal }),
  markRead: (id: string) => api.post<AppNotification>(`/notifications/${id}/read`),
  markAllRead: () => api.post<{ updated: number }>('/notifications/read-all'),
  preferences: (signal?: AbortSignal) =>
    api.get<NotificationPreferences>('/notifications/preferences', { signal }),
  updatePreferences: (input: {
    email?: { marketing?: boolean; reviews?: boolean };
    inApp?: { reviews?: boolean };
  }) => api.put<NotificationPreferences>('/notifications/preferences', input),

  // Reviews
  reviews: async (slug: string, page: number, signal?: AbortSignal) => {
    const body = await requestEnvelope<{ items: Review[]; summary: ReviewSummary }>({
      method: 'GET',
      url: `/events/${slug}/reviews`,
      params: { page, limit: 10 },
      signal,
    });
    return { ...body.data, pagination: body.meta.pagination as PaginationMeta };
  },
  myReview: (slug: string, signal?: AbortSignal) =>
    api.get<MyReviewState>(`/events/${slug}/reviews/me`, { signal }),
  createReview: (slug: string, input: ReviewInput) =>
    api.post<MyReviewState>(`/events/${slug}/reviews`, input),
  reportReview: (id: string, reason: ReviewReportReason) =>
    api.post<{ reported: boolean }>(`/reviews/${id}/report`, { reason }),

  // Analytics
  trackView: (slug: string) =>
    api.post<{ counted: boolean }>(`/events/${slug}/views`, { visitorId: visitorId() }),
  analytics: (orgId: string, from: string, to: string, signal?: AbortSignal) =>
    api.get<EventAnalytics>(`/organizations/${orgId}/analytics`, {
      params: dayBounds(from, to),
      signal,
    }),

  // Marketing
  coupons: (orgId: string, signal?: AbortSignal) =>
    api.get<CouponPerformance[]>(`/organizations/${orgId}/marketing/coupons`, { signal }),
  campaigns: (orgId: string, signal?: AbortSignal) =>
    api.get<Campaign[]>(`/organizations/${orgId}/marketing/campaigns`, {
      params: { limit: 50 },
      signal,
    }),
  createCampaign: (orgId: string, input: CampaignInput) =>
    api.post<Campaign>(`/organizations/${orgId}/marketing/campaigns`, input),
  previewCampaign: (orgId: string, id: string) =>
    api.get<CampaignPreview>(`/organizations/${orgId}/marketing/campaigns/${id}/preview`),
  sendCampaign: (orgId: string, id: string, expectedRecipients: number) =>
    api.post<Campaign>(`/organizations/${orgId}/marketing/campaigns/${id}/send`, {
      confirm: true,
      expectedRecipients,
    }),
  cancelCampaign: (orgId: string, id: string) =>
    api.post<Campaign>(`/organizations/${orgId}/marketing/campaigns/${id}/cancel`),
  unsubscribeInfo: (token: string, signal?: AbortSignal) =>
    api.get<{ organizationName: string }>('/marketing/unsubscribe', { params: { token }, signal }),
  unsubscribe: (token: string) =>
    api.post<{ organizationName: string }>('/marketing/unsubscribe', { token }),

  // Reports
  reports: (orgId: string, signal?: AbortSignal) =>
    api.get<ReportDescriptor[]>(`/organizations/${orgId}/reports`, { signal }),
  downloadReport: (orgId: string, type: ReportType, from: string, to: string) => {
    const params = new URLSearchParams(dayBounds(from, to)).toString();
    return downloadAuthenticated(
      `/organizations/${orgId}/reports/${type}.csv${params ? `?${params}` : ''}`,
      `eventra-${type}.csv`,
    );
  },
};

export function useUnreadCount() {
  const signedIn = useAuthStore((s) => s.status === 'authenticated');
  return useQuery({
    queryKey: engagementKeys.unread,
    queryFn: ({ signal }) => engagementApi.unreadCount(signal),
    enabled: signedIn,
    refetchInterval: 60_000,
  });
}

export function useNotifications(unread: boolean, page: number, enabled = true) {
  return useQuery({
    queryKey: engagementKeys.notifications(unread, page),
    queryFn: ({ signal }) => engagementApi.notifications(unread, page, signal),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useNotificationPreferences() {
  return useQuery({
    queryKey: engagementKeys.preferences,
    queryFn: ({ signal }) => engagementApi.preferences(signal),
  });
}

export function useReviews(slug: string, page: number) {
  return useQuery({
    queryKey: engagementKeys.reviews(slug, page),
    queryFn: ({ signal }) => engagementApi.reviews(slug, page, signal),
    placeholderData: keepPreviousData,
  });
}

export function useMyReview(slug: string) {
  const signedIn = useAuthStore((s) => s.status === 'authenticated');
  return useQuery({
    queryKey: engagementKeys.myReview(slug),
    queryFn: ({ signal }) => engagementApi.myReview(slug, signal),
    enabled: signedIn,
  });
}

export function useAnalytics(orgId: string, from: string, to: string) {
  return useQuery({
    queryKey: engagementKeys.analytics(orgId, from, to),
    queryFn: ({ signal }) => engagementApi.analytics(orgId, from, to, signal),
    placeholderData: keepPreviousData,
  });
}

export function useCouponPerformance(orgId: string) {
  return useQuery({
    queryKey: engagementKeys.coupons(orgId),
    queryFn: ({ signal }) => engagementApi.coupons(orgId, signal),
  });
}

export function useCampaigns(orgId: string) {
  return useQuery({
    queryKey: engagementKeys.campaigns(orgId),
    queryFn: ({ signal }) => engagementApi.campaigns(orgId, signal),
  });
}

export function useReports(orgId: string) {
  return useQuery({
    queryKey: engagementKeys.reports(orgId),
    queryFn: ({ signal }) => engagementApi.reports(orgId, signal),
  });
}
