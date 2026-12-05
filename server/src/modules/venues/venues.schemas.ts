import { VENUE_FACILITIES } from '@eventra/shared';
import { z } from 'zod';

import { emailSchema } from '../auth/auth.schemas.js';
import { eventLocationInputSchema } from '../locations/location.js';
import {
  objectIdSchema,
  optionalText,
  paginationQuery,
  queryBoolean,
  text,
} from '../../utils/schemas.js';

const physicalLocation = eventLocationInputSchema.refine((value) => value.type === 'offline', {
  message: 'A venue is a physical place',
  path: ['type'],
});

const contact = z.strictObject({
  name: optionalText(100),
  email: z
    .union([z.literal(''), emailSchema])
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional(),
  phone: z
    .union([
      z.literal(''),
      z
        .string()
        .trim()
        .regex(/^\+[1-9]\d{6,14}$/, 'Use international format, e.g. +919876543210'),
    ])
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional(),
});

const fields = {
  name: text(2, 120),
  description: optionalText(2000, true),
  location: physicalLocation,
  capacity: z.number().int().min(1).max(1_000_000).nullable().optional(),
  facilities: z
    .array(z.enum(VENUE_FACILITIES))
    .max(VENUE_FACILITIES.length)
    .transform((list) => [...new Set(list)])
    .optional(),
  contact: contact.optional(),
};

export const createVenueSchema = z.strictObject(fields);
export const updateVenueSchema = z
  .strictObject(fields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');
export type CreateVenueInput = z.output<typeof createVenueSchema>;
export type UpdateVenueInput = z.output<typeof updateVenueSchema>;

export const venueParamsSchema = z.object({ venueId: objectIdSchema });
export const venueStatusSchema = z.strictObject({ isActive: z.boolean() });
export const listVenuesQuerySchema = paginationQuery(50, 100).extend({
  active: queryBoolean.optional(),
  q: text(1, 100).optional(),
});
export type ListVenuesQuery = z.output<typeof listVenuesQuerySchema>;
