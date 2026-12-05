import type { AuthSessionResponse, AuthUser } from '@eventra/shared';
import { create } from 'zustand';

/**
 * In-memory authentication state. Deliberately NOT persisted: the access
 * token lives only in this store (lost on reload, restored via the HTTP-only
 * refresh cookie), and the refresh token is never visible to JavaScript.
 */
export type AuthStatus = 'unknown' | 'authenticated' | 'anonymous';

interface AuthState {
  status: AuthStatus;
  user: AuthUser | null;
  accessToken: string | null;
  /** Set when a session ended on its own (expired/revoked), to explain the redirect. */
  sessionEndedReason: 'expired' | null;
  setSession: (session: AuthSessionResponse) => void;
  setUser: (user: AuthUser) => void;
  clear: (reason?: 'expired') => void;
  acknowledgeSessionEnded: () => void;
}

export const useAuthStore = create<AuthState>()((set) => ({
  status: 'unknown',
  user: null,
  accessToken: null,
  sessionEndedReason: null,
  setSession: ({ accessToken, user }) =>
    set({ status: 'authenticated', accessToken, user, sessionEndedReason: null }),
  setUser: (user) => set({ user }),
  clear: (reason) =>
    set({ status: 'anonymous', accessToken: null, user: null, sessionEndedReason: reason ?? null }),
  acknowledgeSessionEnded: () => set({ sessionEndedReason: null }),
}));
