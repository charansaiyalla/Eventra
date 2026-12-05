import type { AuthUser, AvatarUploadSignature, ProfileUpdate } from '@eventra/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { api, requestEnvelope } from '@/lib/api/api-client';
import { uploadSignedImage } from '@/lib/media-upload';
import { useAuthStore } from '@/stores/auth-store';

export const accountKeys = {
  profile: ['account', 'profile'] as const,
  sessions: ['account', 'sessions'] as const,
  capabilities: ['auth', 'config'] as const,
};

export const accountApi = {
  profile: (signal?: AbortSignal) => api.get<AuthUser>('/users/me', { signal }),
  update: (changes: ProfileUpdate) => api.patch<AuthUser>('/users/me', changes),
  avatarSignature: () => api.post<AvatarUploadSignature>('/users/me/avatar/upload-signature'),
  setAvatar: (image: { publicId: string; version?: number }) =>
    api.put<AuthUser>('/users/me/avatar', image),
  removeAvatar: () => api.delete<AuthUser>('/users/me/avatar'),
  changeEmail: async (input: { newEmail: string; password?: string; confirmEmail?: string }) =>
    (await requestEnvelope<null>({ method: 'POST', url: '/users/me/email', data: input })).message,
  confirmEmailChange: (token: string) =>
    api.post<{ email: string }>('/users/me/email/confirm', { token }),
  changePassword: (input: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) => api.post<{ revokedSessions: number }>('/users/me/password', input),
  requestDeletion: (input: { password?: string; confirmEmail?: string; confirmation: 'DELETE' }) =>
    api.post<{ scheduledFor: string }>('/users/me/deletion', input),
  capabilities: (signal?: AbortSignal) =>
    api.get<{ googleEnabled: boolean; avatarUploadsEnabled: boolean }>('/auth/config', { signal }),
};

/** Signs, uploads to Cloudinary, and returns the reference to store as the avatar. */
export async function uploadAvatarFile(file: File): Promise<{ publicId: string; version: number }> {
  return uploadSignedImage(await accountApi.avatarSignature(), file);
}

/** Profile from the API; kept in sync with the in-memory auth user. */
export function useProfile() {
  const setUser = useAuthStore((state) => state.setUser);
  return useQuery({
    queryKey: accountKeys.profile,
    queryFn: async ({ signal }) => {
      const user = await accountApi.profile(signal);
      setUser(user);
      return user;
    },
  });
}

/** Call after any mutation that returns the updated user. */
export function useApplyUser() {
  const queryClient = useQueryClient();
  const setUser = useAuthStore((state) => state.setUser);
  return (user: AuthUser) => {
    queryClient.setQueryData(accountKeys.profile, user);
    setUser(user);
  };
}

export function useAccountCapabilities() {
  return useQuery({
    queryKey: accountKeys.capabilities,
    queryFn: ({ signal }) => accountApi.capabilities(signal),
    staleTime: Infinity,
  });
}
