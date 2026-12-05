import type {
  EventInput,
  EventLocationInput,
  EventVisibility,
  OrganizerEvent,
} from '@eventra/shared';

import { cleanLocation, emptyLocation } from '@/features/locations/location-utils';
import { isoToZonedInput, zonedInputToIso } from '@/lib/zoned-time';

/** Wizard form state: one object across all steps, so nothing is lost when switching steps. */
export interface EventFormValues {
  title: string;
  summary: string;
  description: string;
  categoryId: string;
  subcategoryId: string;
  tags: string;
  timezone: string;
  startsAt: string;
  endsAt: string;
  salesStartAt: string;
  salesEndAt: string;
  location: EventLocationInput;
  hasLocation: boolean;
  ageLimit: string;
  refundPolicyText: string;
  additionalInfo: string;
  visibility: EventVisibility;
  allowCancellation: boolean;
  requiresApproval: boolean;
  refundTiers: { hours: string; percent: string }[];
}

export const WIZARD_STEPS = [
  {
    key: 'basics',
    label: 'Basics',
    fields: ['title', 'summary', 'categoryId', 'subcategoryId', 'tags'],
  },
  {
    key: 'details',
    label: 'Details',
    fields: ['description', 'ageLimit', 'refundPolicyText', 'additionalInfo'],
  },
  {
    key: 'schedule',
    label: 'Schedule',
    fields: ['timezone', 'startsAt', 'endsAt', 'salesStartAt', 'salesEndAt'],
  },
  { key: 'location', label: 'Location', fields: ['location'] },
  { key: 'media', label: 'Media', fields: ['coverImage', 'gallery'] },
  { key: 'tickets', label: 'Tickets', fields: ['tickets'] },
  { key: 'review', label: 'Review', fields: [] },
] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number]['key'];

/** Maps API field paths (e.g. "location.city", "startsAt") to their wizard step. */
export function stepForField(path: string): WizardStep {
  const root = path.split('.')[0] ?? '';
  const mapped = root === 'policies' ? 'ageLimit' : root;
  return (
    WIZARD_STEPS.find((step) => (step.fields as readonly string[]).includes(mapped))?.key ??
    'basics'
  );
}

export function defaultEventValues(): EventFormValues {
  return {
    title: '',
    summary: '',
    description: '',
    categoryId: '',
    subcategoryId: '',
    tags: '',
    timezone: 'Asia/Kolkata',
    startsAt: '',
    endsAt: '',
    salesStartAt: '',
    salesEndAt: '',
    location: emptyLocation(),
    hasLocation: false,
    ageLimit: '',
    refundPolicyText: '',
    additionalInfo: '',
    visibility: 'public',
    allowCancellation: false,
    requiresApproval: true,
    refundTiers: [],
  };
}

export function valuesFromEvent(event: OrganizerEvent): EventFormValues {
  const tz = event.timezone;
  const loc = event.location;
  const location: EventLocationInput = loc
    ? {
        type: loc.type,
        venueId: loc.venueId,
        venueName: loc.venueName,
        addressLine: loc.addressLine,
        area: loc.area,
        city: loc.city,
        stateCode: loc.stateCode,
        countryCode: loc.countryCode,
        postalCode: loc.postalCode,
        coordinates: loc.coordinates,
        onlinePlatform: loc.onlinePlatform,
      }
    : emptyLocation();
  return {
    title: event.title,
    summary: event.summary ?? '',
    description: event.description ?? '',
    categoryId: event.category?.id ?? '',
    subcategoryId: event.subcategory?.id ?? '',
    tags: event.tags.join(', '),
    timezone: tz,
    startsAt: isoToZonedInput(event.startsAt, tz),
    endsAt: isoToZonedInput(event.endsAt, tz),
    salesStartAt: isoToZonedInput(event.salesStartAt, tz),
    salesEndAt: isoToZonedInput(event.salesEndAt, tz),
    location,
    hasLocation: Boolean(event.location),
    ageLimit: event.policies.ageLimit === null ? '' : String(event.policies.ageLimit),
    refundPolicyText: event.policies.refundPolicyText ?? '',
    additionalInfo: event.policies.additionalInfo ?? '',
    visibility: event.visibility,
    allowCancellation: event.policies.refundRules.allowCancellation,
    requiresApproval: event.policies.refundRules.requiresApproval,
    refundTiers: event.policies.refundRules.tiers.map((t) => ({
      hours: String(t.hoursBeforeStart),
      percent: String(t.refundBps / 100),
    })),
  };
}

const orNull = (value: string) => (value.trim() === '' ? null : value.trim());

/** "50" / "12.5" percent -> basis points (string arithmetic). */
export function percentToBps(input: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return bps <= 10_000 ? bps : null;
}

/** Wizard values -> API input. Wall-clock times are converted in the event's time zone. */
export function inputFromValues(values: EventFormValues): EventInput & { title: string } {
  const tz = values.timezone;
  const time = (local: string) => (local ? zonedInputToIso(local, tz) : null);
  const age = values.ageLimit.trim() === '' ? null : Number(values.ageLimit);
  return {
    title: values.title.trim(),
    summary: orNull(values.summary),
    description: orNull(values.description),
    categoryId: orNull(values.categoryId),
    subcategoryId: orNull(values.subcategoryId),
    tags: values.tags
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean),
    timezone: tz,
    startsAt: time(values.startsAt),
    endsAt: time(values.endsAt),
    salesStartAt: time(values.salesStartAt),
    salesEndAt: time(values.salesEndAt),
    location: values.hasLocation ? cleanLocation(values.location) : null,
    policies: {
      ageLimit: age !== null && Number.isFinite(age) ? age : null,
      refundPolicyText: orNull(values.refundPolicyText),
      additionalInfo: orNull(values.additionalInfo),
      refundRules: {
        allowCancellation: values.allowCancellation,
        requiresApproval: values.requiresApproval,
        tiers: values.refundTiers.flatMap((tier) => {
          const hours = Number(tier.hours);
          const bps = percentToBps(tier.percent);
          return Number.isInteger(hours) && hours >= 0 && bps !== null
            ? [{ hoursBeforeStart: hours, refundBps: bps }]
            : [];
        }),
      },
    },
    visibility: values.visibility,
  };
}
