import { EVENT_LOCATION_TYPES, cityKey, findCountry, type EventLocation } from '@eventra/shared';
import { Schema } from 'mongoose';
import { z } from 'zod';

import { objectIdSchema, optionalText } from '../../utils/schemas.js';

/*
 * Event locations: one normalized shape for events and venues. Geocoding is
 * not performed here; coordinates are stored only when supplied (by an
 * organizer or a future configurable geocoding provider), never invented.
 */

const coordinatesSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

/** Raw input shape; `superRefine` adds the cross-field rules. */
export const eventLocationInputSchema = z
  .object({
    type: z.enum(EVENT_LOCATION_TYPES),
    venueId: objectIdSchema.nullable().optional(),
    venueName: optionalText(120),
    addressLine: optionalText(200),
    area: optionalText(80),
    city: optionalText(80),
    stateCode: optionalText(10),
    countryCode: optionalText(2),
    postalCode: optionalText(12),
    coordinates: coordinatesSchema.nullable().optional(),
    onlinePlatform: optionalText(60),
  })
  .superRefine((value, ctx) => {
    const physical = value.type !== 'online';
    if (!physical) return;
    // A saved venue supplies the address (resolved server-side).
    if (value.venueId && !value.city && !value.countryCode) return;
    const country = findCountry(value.countryCode ?? undefined);
    if (!value.countryCode) {
      ctx.addIssue({ code: 'custom', path: ['countryCode'], message: 'Choose a country' });
    } else if (!country) {
      ctx.addIssue({
        code: 'custom',
        path: ['countryCode'],
        message: 'This country is not supported yet',
      });
    }
    if (!value.city) ctx.addIssue({ code: 'custom', path: ['city'], message: 'Enter the city' });
    if (country) {
      if (
        value.stateCode &&
        !country.states.some((s) => s.code === value.stateCode!.toUpperCase())
      ) {
        ctx.addIssue({ code: 'custom', path: ['stateCode'], message: 'Choose a valid state' });
      }
      if (value.postalCode && !new RegExp(country.postalCodePattern).test(value.postalCode)) {
        ctx.addIssue({
          code: 'custom',
          path: ['postalCode'],
          message: `Enter a valid ${country.postalCodeLabel}`,
        });
      }
    }
  });

export type EventLocationInputParsed = z.output<typeof eventLocationInputSchema>;

/** Title-cases words while keeping existing capitals ("navi mumbai" -> "Navi Mumbai"). */
function tidyName(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((word) =>
      word === word.toLowerCase() ? word.charAt(0).toUpperCase() + word.slice(1) : word,
    )
    .join(' ');
}

/**
 * Turns validated input into the stored shape: online events drop address
 * fields, names are tidied, codes upper-cased, and the state name and a
 * display address are derived from reference data.
 */
export function normalizeLocation(input: EventLocationInputParsed): EventLocation {
  const physical = input.type !== 'online';
  const country = physical ? findCountry(input.countryCode ?? undefined) : undefined;
  const stateCode = physical && input.stateCode ? input.stateCode.toUpperCase() : null;
  const state = stateCode
    ? (country?.states.find((s) => s.code === stateCode)?.name ?? null)
    : null;
  const city = physical && input.city ? tidyName(input.city) : null;
  const area = physical && input.area ? tidyName(input.area) : null;
  const venueName = physical ? (input.venueName ?? null) : null;
  const addressLine = physical ? (input.addressLine ?? null) : null;
  const postalCode = physical ? (input.postalCode ?? null) : null;

  const formattedAddress = physical
    ? [
        venueName,
        addressLine,
        area,
        city,
        [state, postalCode].filter(Boolean).join(' ') || null,
        country?.name,
      ]
        .filter((part): part is string => Boolean(part))
        .join(', ')
    : null;

  return {
    type: input.type,
    venueId: input.venueId ?? null,
    venueName,
    addressLine,
    area,
    city,
    cityKey: city ? cityKey(city) : null,
    stateCode,
    state,
    countryCode: country?.code ?? null,
    postalCode,
    formattedAddress: formattedAddress || null,
    coordinates: physical ? (input.coordinates ?? null) : null,
    onlinePlatform: input.type === 'offline' ? null : (input.onlinePlatform ?? null),
  };
}

/** Mongoose sub-schema for a normalized location. Coordinates also stored as GeoJSON for 2dsphere queries. */
export const locationMongooseSchema = new Schema(
  {
    type: { type: String, enum: EVENT_LOCATION_TYPES, required: true },
    venueId: { type: Schema.Types.ObjectId, ref: 'Venue', default: null },
    venueName: { type: String, default: null },
    addressLine: { type: String, default: null },
    area: { type: String, default: null },
    city: { type: String, default: null },
    cityKey: { type: String, default: null },
    stateCode: { type: String, default: null },
    state: { type: String, default: null },
    countryCode: { type: String, default: null },
    postalCode: { type: String, default: null },
    formattedAddress: { type: String, default: null },
    coordinates: {
      type: new Schema({ latitude: Number, longitude: Number }, { _id: false }),
      default: null,
    },
    geo: {
      type: new Schema(
        {
          type: { type: String, enum: ['Point'], required: true },
          coordinates: { type: [Number], required: true },
        },
        { _id: false },
      ),
      default: undefined,
    },
    onlinePlatform: { type: String, default: null },
  },
  { _id: false },
);

/** Stored document form (adds GeoJSON when coordinates exist). */
export function toStoredLocation(location: EventLocation) {
  return {
    ...location,
    venueId: location.venueId,
    geo: location.coordinates
      ? {
          type: 'Point' as const,
          coordinates: [location.coordinates.longitude, location.coordinates.latitude],
        }
      : undefined,
  };
}

/** Reads a stored location back into the API shape (drops `geo`). */
export function serializeLocation(
  stored: (Partial<EventLocation> & { venueId?: unknown }) | null | undefined,
): EventLocation | null {
  if (!stored?.type) return null;
  return {
    type: stored.type,
    venueId: stored.venueId ? String(stored.venueId) : null,
    venueName: stored.venueName ?? null,
    addressLine: stored.addressLine ?? null,
    area: stored.area ?? null,
    city: stored.city ?? null,
    cityKey: stored.cityKey ?? null,
    stateCode: stored.stateCode ?? null,
    state: stored.state ?? null,
    countryCode: stored.countryCode ?? null,
    postalCode: stored.postalCode ?? null,
    formattedAddress: stored.formattedAddress ?? null,
    coordinates:
      stored.coordinates && typeof stored.coordinates.latitude === 'number'
        ? { latitude: stored.coordinates.latitude, longitude: stored.coordinates.longitude }
        : null,
    onlinePlatform: stored.onlinePlatform ?? null,
  };
}
