import { queryClient } from '@/app/query-client';
import { registerAuthBridge } from '@/lib/api/api-client';
import { normalizeApiError } from '@/lib/api/api-error';
import { useAuthStore } from '@/stores/auth-store';

import { authApi } from './api';

let refreshInFlight: Promise<string | null> | null = null;

async function refreshWithRaceRetry(): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const session = await authApi.refresh();
      useAuthStore.getState().setSession(session);
      return session.accessToken;
    } catch (error) {
      // Another tab rotated the cookie a moment ago; the browser now holds the
      // new one, so a single retry succeeds.
      if (normalizeApiError(error).code === 'REFRESH_TOKEN_ROTATED' && attempt === 0) continue;
      return null;
    }
  }
  return null;
}

/**
 * Single-flight refresh shared by app start-up and the API client's 401
 * handling, so concurrent callers never rotate the refresh token twice.
 */
export function refreshSession(): Promise<string | null> {
  refreshInFlight ??= refreshWithRaceRetry().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/** Ends the local session without calling the API (it already considers it over). */
function endSession(reason?: 'expired'): void {
  useAuthStore.getState().clear(reason);
  // Never let one user's cached server data be shown to the next.
  queryClient.clear();
}

let restorePromise: Promise<void> | null = null;

/** Restores the session from the refresh cookie once per page load. */
export function restoreSession(): Promise<void> {
  restorePromise ??= (async () => {
    const token = await refreshSession();
    if (!token) useAuthStore.getState().clear();
  })();
  return restorePromise;
}

export async function logout(): Promise<void> {
  try {
    await authApi.logout();
  } finally {
    endSession();
  }
}

/** Wires the in-memory token store into the API client. Called once at start-up. */
export function installAuthBridge(): void {
  registerAuthBridge({
    getAccessToken: () => useAuthStore.getState().accessToken,
    refreshAccessToken: refreshSession,
    onSessionExpired: () => {
      if (useAuthStore.getState().status === 'authenticated') endSession('expired');
    },
  });
}

/** Test helper: forget the per-page-load restore. */
export function resetSessionStateForTests(): void {
  restorePromise = null;
  refreshInFlight = null;
}
