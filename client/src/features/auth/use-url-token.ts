import { useEffect, useState } from 'react';

const TOKEN_IN_HASH = /(?:^#|&)token=([A-Za-z0-9_-]{43})(?:&|$)/;

/**
 * Reads a one-time token from the URL fragment (`#token=...`), then removes it
 * from the address bar and history so it isn't bookmarked, shared or leaked
 * via the Referer header.
 *
 * Reading happens during render (pure, repeatable); removal happens in an
 * effect, after the render has committed. Doing the removal during render
 * would lose the token whenever React discards and retries a render.
 */
export function useUrlToken(): string | null {
  const [token] = useState(() => TOKEN_IN_HASH.exec(window.location.hash)?.[1] ?? null);

  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + window.location.search,
      );
    }
  }, []);

  return token;
}
