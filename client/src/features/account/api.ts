import type { AuthUser, AvatarUploadSignature, ProfileUpdate } from '@eventra/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';

import { api, requestEnvelope } from '@/lib/api/api-client';
import { ApiError } from '@/lib/api/api-error';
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

/**
 * Uploads directly from the browser to Cloudinary with the API-issued
 * signature (the file never passes through our API). Returns the reference
 * the API then validates and stores.
 */
export async function uploadAvatarFile(file: File): Promise<{ publicId: string; version: number }> {
  const signature = await accountApi.avatarSignature();
  if (file.size > signature.maxBytes) {
    throw new ApiError({
      status: null,
      code: 'FILE_TOO_LARGE',
      message: 'Choose an image under 5 MB',
    });
  }
  const form = new FormData();
  form.append('file', file);
  form.append('api_key', signature.apiKey);
  form.append('timestamp', String(signature.timestamp));
  form.append('signature', signature.signature);
  form.append('folder', signature.folder);
  form.append('public_id', signature.publicId);
  form.append('allowed_formats', signature.allowedFormats);
  try {
    const { data } = await axios.post<{ public_id: string; version: number }>(
      signature.uploadUrl,
      form,
      {
        timeout: 60_000,
      },
    );
    return { publicId: data.public_id, version: data.version };
  } catch (error) {
    throw new ApiError({
      status: null,
      code: 'UPLOAD_FAILED',
      message: 'The image could not be uploaded. Try a JPG, PNG or WebP under 5 MB.',
      cause: error,
    });
  }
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
