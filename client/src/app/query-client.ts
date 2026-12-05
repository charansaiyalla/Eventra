import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';

import { normalizeApiError } from '@/lib/api/api-error';

/** Retry transient failures (network, 5xx) at most twice; never client errors. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  const apiError = normalizeApiError(error);
  if (apiError.isCanceled || apiError.isClientError) return false;
  return failureCount < 2;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache(),
    mutationCache: new MutationCache(),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: shouldRetry,
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

export const queryClient = createQueryClient();
