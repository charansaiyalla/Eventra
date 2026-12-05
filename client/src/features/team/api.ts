import type {
  InvitationPreview,
  InvitationSummary,
  Permission,
  RoleSummary,
  SystemRoleKey,
  TeamMember,
} from '@eventra/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '@/lib/api/api-client';

export const teamKeys = {
  members: (orgId: string) => ['organizations', orgId, 'members'] as const,
  invitations: (orgId: string) => ['organizations', orgId, 'invitations'] as const,
  roles: (orgId: string) => ['organizations', orgId, 'roles'] as const,
  catalog: (orgId: string) => ['organizations', orgId, 'permissions'] as const,
};

export interface PermissionCatalog {
  permissions: { key: Permission; description: string }[];
  groups: { label: string; permissions: Permission[] }[];
  systemRoles: { key: SystemRoleKey; name: string; description: string }[];
}

const base = (orgId: string) => `/organizations/${orgId}`;

export const teamApi = {
  members: (orgId: string, signal?: AbortSignal) =>
    api.get<TeamMember[]>(`${base(orgId)}/members`, { signal }),
  member: (orgId: string, membershipId: string, signal?: AbortSignal) =>
    api.get<TeamMember>(`${base(orgId)}/members/${membershipId}`, { signal }),
  changeRole: (orgId: string, membershipId: string, roleId: string) =>
    api.patch<TeamMember>(`${base(orgId)}/members/${membershipId}/role`, { roleId }),
  suspend: (orgId: string, membershipId: string) =>
    api.post<TeamMember>(`${base(orgId)}/members/${membershipId}/suspend`),
  reactivate: (orgId: string, membershipId: string) =>
    api.post<TeamMember>(`${base(orgId)}/members/${membershipId}/reactivate`),
  remove: (orgId: string, membershipId: string) =>
    api.delete<null>(`${base(orgId)}/members/${membershipId}`),
  leave: (orgId: string) => api.delete<null>(`${base(orgId)}/membership`),
  transferOwnership: (orgId: string, membershipId: string) =>
    api.post<null>(`${base(orgId)}/ownership/transfer`, { membershipId }),

  invitations: (orgId: string, signal?: AbortSignal) =>
    api.get<InvitationSummary[]>(`${base(orgId)}/invitations`, { signal }),
  invite: (orgId: string, input: { email: string; roleId: string }) =>
    api.post<InvitationSummary>(`${base(orgId)}/invitations`, input),
  resend: (orgId: string, invitationId: string) =>
    api.post<InvitationSummary>(`${base(orgId)}/invitations/${invitationId}/resend`),
  revoke: (orgId: string, invitationId: string) =>
    api.delete<null>(`${base(orgId)}/invitations/${invitationId}`),

  roles: (orgId: string, signal?: AbortSignal) =>
    api.get<RoleSummary[]>(`${base(orgId)}/roles`, { signal }),
  catalog: (orgId: string, signal?: AbortSignal) =>
    api.get<PermissionCatalog>(`${base(orgId)}/permissions`, { signal }),
  createRole: (
    orgId: string,
    input: { name: string; description: string | null; permissions: Permission[] },
  ) => api.post<RoleSummary>(`${base(orgId)}/roles`, input),
  updateRole: (
    orgId: string,
    roleId: string,
    input: { name?: string; description?: string | null; permissions?: Permission[] },
  ) => api.patch<RoleSummary>(`${base(orgId)}/roles/${roleId}`, input),
  deleteRole: (orgId: string, roleId: string, reassignTo?: string) =>
    api.delete<{ reassigned: number }>(`${base(orgId)}/roles/${roleId}`, {
      params: reassignTo ? { reassignTo } : undefined,
    }),

  previewInvitation: (token: string) =>
    api.post<InvitationPreview>('/invitations/preview', { token }),
  acceptInvitation: (token: string) =>
    api.post<{ organizationId: string }>('/invitations/accept', { token }),
};

export function useMembers(orgId: string) {
  return useQuery({
    queryKey: teamKeys.members(orgId),
    queryFn: ({ signal }) => teamApi.members(orgId, signal),
  });
}

export function useInvitations(orgId: string, enabled = true) {
  return useQuery({
    queryKey: teamKeys.invitations(orgId),
    queryFn: ({ signal }) => teamApi.invitations(orgId, signal),
    enabled,
  });
}

export function useRoles(orgId: string) {
  return useQuery({
    queryKey: teamKeys.roles(orgId),
    queryFn: ({ signal }) => teamApi.roles(orgId, signal),
  });
}

export function usePermissionCatalog(orgId: string) {
  return useQuery({
    queryKey: teamKeys.catalog(orgId),
    queryFn: ({ signal }) => teamApi.catalog(orgId, signal),
    staleTime: Infinity,
  });
}

/** Refetch everything team-related after a change. */
export function useRefreshTeam(orgId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: teamKeys.members(orgId) }),
      queryClient.invalidateQueries({ queryKey: teamKeys.invitations(orgId) }),
      queryClient.invalidateQueries({ queryKey: teamKeys.roles(orgId) }),
    ]);
}
