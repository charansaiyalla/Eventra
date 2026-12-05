import { MAX_PAGE_SIZE } from '@eventra/shared';
import { z } from 'zod';

/** Trimmed text without control characters. */
export const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^[^\p{Cc}]*$/u, 'Contains invalid characters');

/** Multi-line text: allows newlines and tabs, no other control characters. */
export const longText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine(
      (value) => !/\p{Cc}/u.test(value.replace(/[\n\r\t]/g, '')),
      'Contains invalid characters',
    );

/** Optional text where '' clears the field (stored as null). */
export const optionalText = (max: number, multiline = false) =>
  (multiline ? longText(0, max) : text(0, max))
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional();

export const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and hyphens');

/** Query-string booleans: "true"/"1" and "false"/"0". */
export const queryBoolean = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

export const paginationQuery = (defaultLimit = 20, maxLimit = MAX_PAGE_SIZE) =>
  z.object({
    page: z.coerce.number().int().min(1).max(1000).prefault(1),
    limit: z.coerce.number().int().min(1).max(maxLimit).prefault(defaultLimit),
  });

/** A Cloudinary image reference returned by a signed upload. */
export const imageRefSchema = z.object({
  publicId: z.string().min(1).max(255),
  version: z.number().int().positive().optional(),
});
