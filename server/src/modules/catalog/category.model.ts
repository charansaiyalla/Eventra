import { CATEGORY_ICONS } from '@eventra/shared';
import { model, Schema, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

const imageSchema = new Schema(
  {
    provider: { type: String, enum: ['cloudinary'], required: true },
    publicId: { type: String, required: true, maxlength: 255 },
    version: { type: Number, default: null },
  },
  { _id: false },
);

/**
 * Platform-wide event categories (managed by platform administrators).
 * Categories are deactivated, not deleted, once anything references them,
 * so existing events keep a valid category.
 */
const categorySchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    slug: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      maxlength: 80,
    },
    description: { type: String, default: null, trim: true, maxlength: 500 },
    icon: { type: String, enum: [...CATEGORY_ICONS, null], default: null },
    image: { type: imageSchema, default: null },
    parentId: { type: Schema.Types.ObjectId, ref: 'Category', default: null },
    isActive: { type: Boolean, default: true },
    isFeatured: { type: Boolean, default: false },
    displayOrder: { type: Number, default: 0, min: 0, max: 10_000 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { ...baseSchemaOptions, collection: 'categories' },
);

categorySchema.index({ slug: 1 }, { unique: true, name: 'slug_unique' });
// Names unique among siblings, case-insensitively ("Music" vs "music").
categorySchema.index(
  { parentId: 1, name: 1 },
  { unique: true, name: 'parent_name_unique', collation: { locale: 'en', strength: 2 } },
);
// Public listing: active categories in display order.
categorySchema.index({ isActive: 1, displayOrder: 1, name: 1 }, { name: 'active_order' });

export type Category = InferSchemaType<typeof categorySchema>;
export const CategoryModel = model('Category', categorySchema);
export type CategoryDocument = ReturnType<(typeof CategoryModel)['hydrate']>;
