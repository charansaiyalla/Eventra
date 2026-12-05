import type {
  AvatarUploadSignature,
  Organization,
  OrganizationSettings,
  OrganizationSummary,
  Permission,
} from '@eventra/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '@/lib/api/api-client';

export const orgKeys = {
  all: ['organizations'] as const,
  mine: ['organizations', 'mine'] as const,
  detail: (id: string) => ['organizations', id] as const,
};

export interface OrganizationInput {
  name: string;
  description?: string | null;
  contactEmail: string;
  contactPhone?: string | null;
  website?: string | null;
  address?: Partial<Organization['address']>;
  socialLinks?: Partial<Organization['socialLinks']>;
}

export const orgApi = {
  mine: (signal?: AbortSignal) => api.get<OrganizationSummary[]>('/organizations', { signal }),
  get: (id: string, signal?: AbortSignal) =>
    api.get<Organization>(`/organizations/${id}`, { signal }),
  create: (input: OrganizationInput) => api.post<Organization>('/organizations', input),
  update: (id: string, input: Partial<OrganizationInput>) =>
    api.patch<Organization>(`/organizations/${id}`, input),
  updateSettings: (id: string, input: Partial<OrganizationSettings>) =>
    api.patch<Organization>(`/organizations/${id}/settings`, input),
  submitVerification: (
    id: string,
    input: { legalName: string; registrationNumber?: string | null; note?: string | null },
  ) => api.post<Organization>(`/organizations/${id}/verification`, input),
  imageSignature: (id: string) =>
    api.post<AvatarUploadSignature>(`/organizations/${id}/images/upload-signature`),
  setImage: (id: string, kind: 'logo' | 'cover', image: { publicId: string; version?: number }) =>
    api.put<Organization>(`/organizations/${id}/images/${kind}`, image),
  removeImage: (id: string, kind: 'logo' | 'cover') =>
    api.delete<Organization>(`/organizations/${id}/images/${kind}`),
};

export function useMyOrganizations() {
  return useQuery({ queryKey: orgKeys.mine, queryFn: ({ signal }) => orgApi.mine(signal) });
}

export function useOrganization(id: string | undefined) {
  return useQuery({
    queryKey: orgKeys.detail(id ?? 'none'),
    queryFn: ({ signal }) => orgApi.get(id!, signal),
    enabled: Boolean(id),
  });
}

/** Writes a fresh organization into the cache and refreshes the switcher list. */
export function useApplyOrganization() {
  const queryClient = useQueryClient();
  return (organization: Organization) => {
    queryClient.setQueryData(orgKeys.detail(organization.id), organization);
    void queryClient.invalidateQueries({ queryKey: orgKeys.mine });
  };
}

/** UI hint only: the API enforces every permission itself. */
export function can(
  organization: Pick<Organization, 'membership'> | undefined,
  permission: Permission,
): boolean {
  return Boolean(organization?.membership.permissions.includes(permission));
}
