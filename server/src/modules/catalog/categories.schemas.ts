import { CATEGORY_ICONS } from '@eventra/shared';
import { z } from 'zod';

import {
  imageRefSchema,
  objectIdSchema,
  optionalText,
  slugSchema,
  text,
} from '../../utils/schemas.js';

export const categoryIdParamsSchema = z.object({ categoryId: objectIdSchema });
export const categorySlugParamsSchema = z.object({ slug: slugSchema });

export const createCategorySchema = z.strictObject({
  name: text(2, 60),
  slug: slugSchema.optional(),
  description: optionalText(500),
  icon: z.enum(CATEGORY_ICONS).nullable().optional(),
  parentId: objectIdSchema.nullable().optional(),
  isFeatured: z.boolean().optional(),
  displayOrder: z.number().int().min(0).max(10_000).optional(),
});

export const updateCategorySchema = createCategorySchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');

export const categoryStatusSchema = z.strictObject({ isActive: z.boolean() });

export const reorderCategoriesSchema = z.strictObject({
  ids: z.array(objectIdSchema).min(1).max(500),
});

export const categoryImageSchema = z.strictObject({ image: imageRefSchema.nullable() });
