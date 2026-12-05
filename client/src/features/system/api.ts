import type { HealthStatus } from '@eventra/shared';
import { useQuery } from '@tanstack/react-query';

import { api } from '@/lib/api/api-client';

export const systemKeys = {
  health: ['system', 'health'] as const,
};

export function useApiHealth() {
  return useQuery({
    queryKey: systemKeys.health,
    queryFn: ({ signal }) => api.get<HealthStatus>('/health', { signal }),
    retry: false,
    staleTime: 60_000,
  });
}
