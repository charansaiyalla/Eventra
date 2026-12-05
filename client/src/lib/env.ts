import { z } from 'zod';

const clientEnvSchema = z.object({
  VITE_API_BASE_URL: z.url().default('http://localhost:4000/api/v1'),
});

const parsed = clientEnvSchema.safeParse(import.meta.env);

if (!parsed.success) {
  throw new Error('Invalid client environment configuration:\n' + z.prettifyError(parsed.error));
}

export const clientEnv = {
  apiBaseUrl: parsed.data.VITE_API_BASE_URL,
} as const;
