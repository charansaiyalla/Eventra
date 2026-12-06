// zod/mini is tree-shakable, keeping full Zod out of the entry chunk.
import * as z from 'zod/mini';

const clientEnvSchema = z.object({
  VITE_API_BASE_URL: z._default(z.url(), 'http://localhost:4000/api/v1'),
  /** Public OAuth client ID for Google Identity Services. Google Login is hidden without it. */
  VITE_GOOGLE_CLIENT_ID: z.optional(z.string()),
  /** Canonical public origin (e.g. https://eventra.example). Defaults to the current origin. */
  VITE_SITE_URL: z.optional(z.string()),
});

const parsed = clientEnvSchema.safeParse(import.meta.env);

if (!parsed.success) {
  throw new Error('Invalid client environment configuration:\n' + z.prettifyError(parsed.error));
}

export const clientEnv = {
  apiBaseUrl: parsed.data.VITE_API_BASE_URL,
  googleClientId: parsed.data.VITE_GOOGLE_CLIENT_ID || undefined,
  siteUrl: (parsed.data.VITE_SITE_URL || '').replace(/\/+$/, '') || undefined,
} as const;
