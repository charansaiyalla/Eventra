import {
  DEFAULT_COUNTRY_CODE,
  type EventLocationInput,
  type EventLocationType,
} from '@eventra/shared';

export function emptyLocation(type: EventLocationType = 'offline'): EventLocationInput {
  return { type, countryCode: DEFAULT_COUNTRY_CODE };
}

/** Drops empty strings and incomplete coordinates before sending to the API. */
export function cleanLocation(value: EventLocationInput): EventLocationInput {
  const out: Record<string, unknown> = { type: value.type };
  for (const [key, raw] of Object.entries(value)) {
    if (key === 'type') continue;
    if (typeof raw === 'string') out[key] = raw.trim() === '' ? null : raw.trim();
    else out[key] = raw;
  }
  const c = value.coordinates;
  out.coordinates = c && Number.isFinite(c.latitude) && Number.isFinite(c.longitude) ? c : null;
  return out as unknown as EventLocationInput;
}
