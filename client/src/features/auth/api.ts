import type { AuthSessionResponse, AuthUser, SessionSummary } from '@eventra/shared';

import { api, requestEnvelope } from '@/lib/api/api-client';

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
  acceptTerms: true;
}

/** Thin, typed wrappers around the /auth endpoints. */
export const authApi = {
  config: (signal?: AbortSignal) => api.get<{ googleEnabled: boolean }>('/auth/config', { signal }),

  /** Returns the server's generic message (same for new and existing emails). */
  register: async (input: RegisterInput) =>
    (await requestEnvelope<null>({ method: 'POST', url: '/auth/register', data: input })).message,

  login: (input: { email: string; password: string }) =>
    api.post<AuthSessionResponse>('/auth/login', input, { skipAuthRefresh: true }),

  google: (credential: string) =>
    api.post<AuthSessionResponse>('/auth/google', { credential }, { skipAuthRefresh: true }),

  /** Uses the HTTP-only refresh cookie; never retried through the 401 interceptor. */
  refresh: () =>
    api.post<AuthSessionResponse>('/auth/refresh', undefined, { skipAuthRefresh: true }),

  logout: () => api.post<null>('/auth/logout', undefined, { skipAuthRefresh: true }),

  logoutAll: () => api.post<{ revoked: number }>('/auth/logout-all'),

  verifyEmail: (token: string) =>
    api.post<{ verified: boolean; alreadyVerified: boolean }>('/auth/verify-email', { token }),

  resendVerification: async (email: string) =>
    (
      await requestEnvelope<null>({
        method: 'POST',
        url: '/auth/resend-verification',
        data: { email },
      })
    ).message,

  forgotPassword: async (email: string) =>
    (await requestEnvelope<null>({ method: 'POST', url: '/auth/forgot-password', data: { email } }))
      .message,

  resetPassword: (input: { token: string; password: string; confirmPassword: string }) =>
    api.post<null>('/auth/reset-password', input),

  me: (signal?: AbortSignal) => api.get<AuthUser>('/auth/me', { signal }),

  sessions: (signal?: AbortSignal) => api.get<SessionSummary[]>('/auth/sessions', { signal }),
  revokeSession: (sessionId: string) => api.delete<null>(`/auth/sessions/${sessionId}`),
  revokeOtherSessions: () => api.delete<{ revoked: number }>('/auth/sessions'),
};
