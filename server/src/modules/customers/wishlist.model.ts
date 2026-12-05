import { model, Schema } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';

/** One saved event per (user, event). Owned by the user; never readable by others. */
const wishlistItemSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    eventId: { type: Schema.Types.ObjectId, ref: 'Event', required: true },
  },
  { ...baseSchemaOptions, collection: 'wishlist_items' },
);

wishlistItemSchema.index({ userId: 1, eventId: 1 }, { unique: true, name: 'user_event_unique' });
wishlistItemSchema.index({ userId: 1, createdAt: -1, _id: -1 }, { name: 'user_recent' });

export const WishlistItemModel = model('WishlistItem', wishlistItemSchema);
