// zod/mini is tree-shakable, keeping full Zod out of the entry chunk.
import * as z from 'zod/mini';

const clientEnvSchema = z.object({
  VITE_API_BASE_URL: z._default(z.url(), 'http://localhost:4000/api/v1'),
});

const parsed = clientEnvSchema.safeParse(import.meta.env);

if (!parsed.success) {
  throw new Error('Invalid client environment configuration:\n' + z.prettifyError(parsed.error));
}

export const clientEnv = {
  apiBaseUrl: parsed.data.VITE_API_BASE_URL,
} as const;
