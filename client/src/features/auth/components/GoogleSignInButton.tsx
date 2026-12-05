import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { clientEnv } from '@/lib/env';

import { authApi } from '../api';

interface GoogleCredentialResponse {
  credential: string;
}

interface GoogleIdentityServices {
  accounts: {
    id: {
      initialize: (options: {
        client_id: string;
        callback: (response: GoogleCredentialResponse) => void;
        ux_mode?: 'popup';
        auto_select?: boolean;
        itp_support?: boolean;
      }) => void;
      renderButton: (element: HTMLElement, options: Record<string, unknown>) => void;
    };
  };
}

declare global {
  interface Window {
    google?: GoogleIdentityServices;
  }
}

const GIS_SRC = 'https://accounts.google.com/gsi/client';
let scriptPromise: Promise<void> | null = null;

function loadGoogleScript(): Promise<void> {
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('Google sign-in failed to load'));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

interface GoogleSignInButtonProps {
  /** Receives the Google ID token; the API verifies it. */
  onCredential: (credential: string) => void;
  text?: 'signin_with' | 'signup_with' | 'continue_with';
}

/**
 * Google Identity Services button. Rendered only when both the client
 * (VITE_GOOGLE_CLIENT_ID) and the API (GOOGLE_CLIENT_ID) have Google enabled.
 */
export function GoogleSignInButton({
  onCredential,
  text = 'continue_with',
}: GoogleSignInButtonProps) {
  const container = useRef<HTMLDivElement>(null);
  const callback = useRef(onCredential);
  const [failed, setFailed] = useState(false);
  const clientId = clientEnv.googleClientId;

  useEffect(() => {
    callback.current = onCredential;
  }, [onCredential]);

  const { data } = useQuery({
    queryKey: ['auth', 'config'],
    queryFn: ({ signal }) => authApi.config(signal),
    enabled: Boolean(clientId),
    staleTime: Infinity,
  });
  const enabled = Boolean(clientId && data?.googleEnabled);

  useEffect(() => {
    if (!enabled || !clientId) return;
    let cancelled = false;
    loadGoogleScript()
      .then(() => {
        if (cancelled || !container.current || !window.google) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (response) => callback.current(response.credential),
          ux_mode: 'popup',
          itp_support: true,
        });
        window.google.accounts.id.renderButton(container.current, {
          type: 'standard',
          theme: 'filled_black',
          size: 'large',
          shape: 'rectangular',
          text,
          width: container.current.offsetWidth || 320,
        });
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [enabled, clientId, text]);

  if (!enabled || failed) return null;

  return (
    <div className="grid gap-4">
      <div ref={container} className="flex min-h-10 justify-center [color-scheme:light]" />
      <div className="flex items-center gap-3 text-xs text-muted" aria-hidden>
        <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}
