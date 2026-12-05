import { useState } from 'react';

/**
 * Reads a one-time token from the URL fragment (`#token=...`) once, then
 * removes it from the address bar and history so it isn't bookmarked, shared
 * or leaked via the Referer header.
 */
export function useUrlToken(): string | null {
  const [token] = useState(() => {
    const match = /(?:^#|&)token=([A-Za-z0-9_-]{43})(?:&|$)/.exec(window.location.hash);
    if (window.location.hash) {
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + window.location.search,
      );
    }
    return match?.[1] ?? null;
  });
  return token;
}
