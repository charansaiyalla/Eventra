import type {
  AdminAuditEntry,
  AdminDashboard,
  AdminEventDetail,
  AdminEventRow,
  AdminOrganizationDetail,
  AdminOrganizationRow,
  AdminUserDetail,
  AdminUserRow,
  EventModerationAction,
  ModerationReview,
  OrganizationVerificationDecision,
  OversightBooking,
  OversightCheckin,
  OversightPayment,
  OversightRefund,
  OversightTicket,
  PaginationMeta,
  Plan,
  PlanInput,
  PlatformSettings,
  PlatformStatus,
  ReconciliationExceptions,
  Subscription,
  SubscriptionStatus,
} from '@eventra/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { api, requestEnvelope } from '@/lib/api/api-client';

export type Paged<T> = { items: T[]; pagination: PaginationMeta };

async function paged<T>(
  url: string,
  params: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Paged<T>> {
  const clean = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== '' && v !== undefined),
  );
  const body = await requestEnvelope<T[]>({ method: 'GET', url, params: clean, signal });
  return { items: body.data, pagination: body.meta.pagination as PaginationMeta };
}

export const adminKeys = {
  all: ['admin'] as const,
  dashboard: ['admin', 'dashboard'] as const,
  list: (name: string, params: Record<string, unknown>) => ['admin', name, params] as const,
  detail: (name: string, id: string) => ['admin', name, 'detail', id] as const,
  settings: ['admin', 'settings'] as const,
  plans: ['admin', 'plans'] as const,
  admins: ['admin', 'admins'] as const,
  exceptions: ['admin', 'exceptions'] as const,
  platformStatus: ['platform', 'status'] as const,
};

export const adminApi = {
  dashboard: (signal?: AbortSignal) => api.get<AdminDashboard>('/admin/dashboard', { signal }),
  users: (params: Record<string, unknown>, signal?: AbortSignal) =>
    paged<AdminUserRow>('/admin/users', params, signal),
  user: (id: string, signal?: AbortSignal) =>
    api.get<AdminUserDetail>(`/admin/users/${id}`, { signal }),
  suspendUser: (id: string, reason: string) =>
    api.post<AdminUserDetail>(`/admin/users/${id}/suspend`, { reason }),
  reactivateUser: (id: string, reason: string) =>
    api.post<AdminUserDetail>(`/admin/users/${id}/reactivate`, { reason }),
  setPlatformRole: (id: string, role: 'user' | 'super_admin', reason: string) =>
    api.post<AdminUserDetail>(`/admin/users/${id}/platform-role`, { role, reason }),
  admins: (signal?: AbortSignal) => api.get<AdminUserRow[]>('/admin/admins', { signal }),

  organizations: (params: Record<string, unknown>, signal?: AbortSignal) =>
    paged<AdminOrganizationRow>('/admin/organizations', params, signal),
  organization: (id: string, signal?: AbortSignal) =>
    api.get<AdminOrganizationDetail>(`/admin/organizations/${id}`, { signal }),
  decideVerification: (
    id: string,
    decision: OrganizationVerificationDecision,
    message: string | null,
  ) =>
    api.post<AdminOrganizationDetail>(`/admin/organizations/${id}/verification`, {
      decision,
      ...(message && { message }),
    }),
  setOrganizationStatus: (id: string, status: 'active' | 'suspended', reason: string) =>
    api.post<AdminOrganizationDetail>(`/admin/organizations/${id}/suspension`, { status, reason }),
  setSubscription: (
    id: string,
    input: {
      planId: string;
      status: SubscriptionStatus;
      trialEndsAt?: string | null;
      currentPeriodEnd?: string | null;
      note?: string | null;
    },
  ) => api.put<Subscription>(`/admin/organizations/${id}/subscription`, input),

  events: (params: Record<string, unknown>, signal?: AbortSignal) =>
    paged<AdminEventRow>('/admin/moderation/events', params, signal),
  event: (id: string, signal?: AbortSignal) =>
    api.get<AdminEventDetail>(`/admin/moderation/events/${id}`, { signal }),
  moderateEvent: (id: string, action: EventModerationAction, note: string | null) =>
    api.post<AdminEventDetail>(`/admin/moderation/events/${id}/actions`, {
      action,
      ...(note && { note }),
    }),

  reviews: (params: Record<string, unknown>, signal?: AbortSignal) =>
    paged<ModerationReview>('/admin/reviews', params, signal),
  moderateReview: (id: string, status: 'published' | 'hidden' | 'rejected', note: string | null) =>
    api.post<ModerationReview>(`/admin/reviews/${id}/moderate`, { status, ...(note && { note }) }),

  bookings: (params: Record<string, unknown>, signal?: AbortSignal) =>
    paged<OversightBooking>('/admin/oversight/bookings', params, signal),
  payments: (params: Record<string, unknown>, signal?: AbortSignal) =>
    paged<OversightPayment>('/admin/oversight/payments', params, signal),
  refunds: (params: Record<string, unknown>, signal?: AbortSignal) =>
    paged<OversightRefund>('/admin/oversight/refunds', params, signal),
  tickets: (params: Record<string, unknown>, signal?: AbortSignal) =>
    paged<OversightTicket>('/admin/oversight/tickets', params, signal),
  checkins: (params: Record<string, unknown>, signal?: AbortSignal) =>
    paged<OversightCheckin>('/admin/oversight/checkins', params, signal),
  exceptions: (signal?: AbortSignal) =>
    api.get<ReconciliationExceptions>('/admin/oversight/exceptions', { signal }),

  plans: (signal?: AbortSignal) => api.get<Plan[]>('/admin/plans', { signal }),
  createPlan: (input: PlanInput) => api.post<Plan>('/admin/plans', input),
  updatePlan: (id: string, input: PlanInput) => api.put<Plan>(`/admin/plans/${id}`, input),

  settings: (signal?: AbortSignal) => api.get<PlatformSettings>('/admin/settings', { signal }),
  updateSettings: (
    patch: Partial<Omit<PlatformSettings, 'features' | 'updatedAt'>> & {
      features?: Partial<PlatformSettings['features']>;
    },
  ) => api.patch<PlatformSettings>('/admin/settings', patch),

  auditLogs: (params: Record<string, unknown>, signal?: AbortSignal) =>
    paged<AdminAuditEntry>('/admin/audit-logs', params, signal),

  platformStatus: (signal?: AbortSignal) => api.get<PlatformStatus>('/platform/status', { signal }),
};

export function useAdminList<T>(
  name: string,
  fetcher: (params: Record<string, unknown>, signal?: AbortSignal) => Promise<Paged<T>>,
  params: Record<string, unknown>,
) {
  return useQuery({
    queryKey: adminKeys.list(name, params),
    queryFn: ({ signal }) => fetcher(params, signal),
    placeholderData: keepPreviousData,
  });
}

export function usePlatformStatus() {
  return useQuery({
    queryKey: adminKeys.platformStatus,
    queryFn: ({ signal }) => adminApi.platformStatus(signal),
    staleTime: 30_000,
    retry: false,
  });
}
