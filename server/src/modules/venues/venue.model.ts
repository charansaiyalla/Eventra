import { VENUE_FACILITIES } from '@eventra/shared';
import { model, Schema, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';
import { locationMongooseSchema } from '../locations/location.js';

/** Reusable venues owned by one organization. Events snapshot a venue's address when they use it. */
const venueSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: null, maxlength: 2000 },
    location: { type: locationMongooseSchema, required: true },
    capacity: { type: Number, default: null, min: 1, max: 1_000_000 },
    facilities: { type: [{ type: String, enum: VENUE_FACILITIES }], default: [] },
    contact: {
      type: new Schema(
        {
          name: { type: String, default: null, maxlength: 100 },
          email: { type: String, default: null, maxlength: 254 },
          phone: { type: String, default: null, maxlength: 20 },
        },
        { _id: false },
      ),
      default: () => ({}),
    },
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { ...baseSchemaOptions, collection: 'venues' },
);

venueSchema.index(
  { organizationId: 1, name: 1 },
  { unique: true, name: 'org_name_unique', collation: { locale: 'en', strength: 2 } },
);
venueSchema.index({ organizationId: 1, isActive: 1, name: 1 }, { name: 'org_active_name' });

export type Venue = InferSchemaType<typeof venueSchema>;
export const VenueModel = model('Venue', venueSchema);
