import type { CustomerDashboard, PaginationMeta, WishlistItem } from '@eventra/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api, requestEnvelope } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';

export const customerKeys = {
  dashboard: ['me', 'dashboard'] as const,
  wishlist: (page: number) => ['me', 'wishlist', 'list', page] as const,
  wishlistAll: ['me', 'wishlist'] as const,
  status: (ids: readonly string[]) =>
    ['me', 'wishlist', 'status', [...ids].sort().join(',')] as const,
};

export const customerApi = {
  dashboard: (signal?: AbortSignal) =>
    api.get<CustomerDashboard>('/users/me/dashboard', { signal }),
  wishlist: async (page: number, signal?: AbortSignal) => {
    const body = await requestEnvelope<WishlistItem[]>({
      method: 'GET',
      url: '/users/me/wishlist',
      params: { page, limit: 12 },
      signal,
    });
    return { items: body.data, pagination: body.meta.pagination as PaginationMeta };
  },
  wishlistStatus: (eventIds: readonly string[], signal?: AbortSignal) =>
    api.get<string[]>('/users/me/wishlist/status', {
      params: { eventIds: eventIds.join(',') },
      signal,
    }),
  save: (eventId: string) => api.put<{ saved: boolean }>(`/users/me/wishlist/${eventId}`),
  unsave: (eventId: string) => api.delete<{ saved: boolean }>(`/users/me/wishlist/${eventId}`),
};

export function useCustomerDashboard() {
  return useQuery({
    queryKey: customerKeys.dashboard,
    queryFn: ({ signal }) => customerApi.dashboard(signal),
  });
}

export function useWishlist(page: number) {
  return useQuery({
    queryKey: customerKeys.wishlist(page),
    queryFn: ({ signal }) => customerApi.wishlist(page, signal),
    placeholderData: keepPreviousData,
  });
}

/** Saved state for a set of events; only asked when signed in. */
export function useWishlistStatus(eventIds: readonly string[]) {
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  return useQuery({
    queryKey: customerKeys.status(eventIds),
    queryFn: ({ signal }) => customerApi.wishlistStatus(eventIds, signal),
    enabled: signedIn && eventIds.length > 0,
    select: (ids) => new Set(ids),
  });
}

/** Save / unsave with an optimistic heart; the server result (or a rollback) settles it. */
export function useToggleWishlist() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ eventId, saved }: { eventId: string; saved: boolean }) =>
      saved ? customerApi.save(eventId) : customerApi.unsave(eventId),
    onMutate: async ({ eventId, saved }) => {
      await queryClient.cancelQueries({ queryKey: ['me', 'wishlist', 'status'] });
      const previous = queryClient.getQueriesData<string[]>({
        queryKey: ['me', 'wishlist', 'status'],
      });
      for (const [key, ids] of previous) {
        if (!ids) continue;
        queryClient.setQueryData(
          key,
          saved ? [...new Set([...ids, eventId])] : ids.filter((id) => id !== eventId),
        );
      }
      return { previous };
    },
    onError: (_error, _vars, context) => {
      for (const [key, ids] of context?.previous ?? []) queryClient.setQueryData(key, ids);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: customerKeys.wishlistAll });
      void queryClient.invalidateQueries({ queryKey: customerKeys.dashboard });
    },
  });
}
