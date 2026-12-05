import { z } from 'zod';

/**
 * Demonstration schemas for the validation pipeline. Not a business model:
 * real event/user/booking schemas arrive with their modules.
 */
export const echoParamsSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{3,40}$/, 'must be 3-40 lowercase letters, digits or hyphens'),
});

export const echoQuerySchema = z.object({
  verbose: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

export const echoBodySchema = z.object({
  title: z.string().trim().min(3).max(120),
  quantity: z.number().int().min(1).max(10),
  tags: z.array(z.string().trim().min(1).max(30)).max(5).default([]),
});
