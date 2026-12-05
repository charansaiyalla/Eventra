import type { ApiSuccessResponse, HealthStatus } from '@eventra/shared';
import { useQuery } from '@tanstack/react-query';

import { apiClient } from '@/lib/api-client';

async function fetchHealth(): Promise<HealthStatus> {
  const { data } = await apiClient.get<ApiSuccessResponse<HealthStatus>>('/health');
  return data.data;
}

export function useApiHealth() {
  return useQuery({
    queryKey: ['system', 'health'],
    queryFn: fetchHealth,
    retry: false,
  });
}
