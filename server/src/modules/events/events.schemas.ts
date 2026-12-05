import { EVENT_LIMITS, EVENT_STATUSES, EVENT_VISIBILITIES } from '@eventra/shared';
import { z } from 'zod';

import {
  longText,
  objectIdSchema,
  optionalText,
  paginationQuery,
  slugSchema,
  text,
} from '../../utils/schemas.js';
import { eventLocationInputSchema } from '../locations/location.js';

export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value.includes('/') || value === 'UTC';
  } catch {
    return false;
  }
}

const timezone = z.string().min(1).max(64).refine(isValidTimeZone, 'Unknown time zone');

/** ISO 8601 with an explicit offset, parsed to a Date; null clears. */
const dateTime = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .nullable()
  .optional();

const tags = z
  .array(text(1, EVENT_LIMITS.tagMax).transform((tag) => tag.toLowerCase()))
  .max(EVENT_LIMITS.tagsMax)
  .transform((list) => [...new Set(list)]);

const policies = z.strictObject({
  ageLimit: z.number().int().min(0).max(99).nullable().optional(),
  refundPolicyText: optionalText(2000, true),
  additionalInfo: optionalText(2000, true),
  refundRules: z
    .strictObject({
      allowCancellation: z.boolean(),
      requiresApproval: z.boolean(),
      tiers: z
        .array(
          z.strictObject({
            hoursBeforeStart: z
              .number()
              .int()
              .min(0)
              .max(24 * 365),
            refundBps: z.number().int().min(0).max(10_000),
          }),
        )
        .max(5)
        .refine(
          (tiers) => new Set(tiers.map((t) => t.hoursBeforeStart)).size === tiers.length,
          'Each tier needs a different number of hours',
        )
        .transform((tiers) => [...tiers].sort((a, b) => b.hoursBeforeStart - a.hoursBeforeStart)),
    })
    .optional(),
});

const eventFields = {
  title: text(EVENT_LIMITS.titleMin, EVENT_LIMITS.titleMax),
  summary: optionalText(EVENT_LIMITS.summaryMax),
  description: longText(0, EVENT_LIMITS.descriptionMax)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional(),
  categoryId: objectIdSchema.nullable().optional(),
  subcategoryId: objectIdSchema.nullable().optional(),
  tags: tags.optional(),
  startsAt: dateTime,
  endsAt: dateTime,
  timezone: timezone.optional(),
  salesStartAt: dateTime,
  salesEndAt: dateTime,
  location: eventLocationInputSchema.nullable().optional(),
  policies: policies.optional(),
  visibility: z.enum(EVENT_VISIBILITIES).optional(),
};

export const createEventSchema = z.strictObject(eventFields);
export type CreateEventInput = z.output<typeof createEventSchema>;

export const updateEventSchema = z
  .strictObject({
    ...eventFields,
    title: eventFields.title.optional(),
    /** Optimistic concurrency: the `version` the client last saw. */
    expectedVersion: z.number().int().min(0).optional(),
  })
  .refine(
    (value) => Object.keys(value).some((key) => key !== 'expectedVersion'),
    'Nothing to update',
  );
export type UpdateEventInput = z.output<typeof updateEventSchema>;

export const eventParamsSchema = z.object({ eventId: objectIdSchema });
export const eventSlugParamsSchema = z.object({ slug: slugSchema });

export const listEventsQuerySchema = paginationQuery(20).extend({
  status: z.enum(EVENT_STATUSES).optional(),
  q: text(1, 100).optional(),
  sort: z.enum(['updated', 'starts']).prefault('updated'),
});
export type ListEventsQuery = z.output<typeof listEventsQuerySchema>;

export const cancelEventSchema = z.strictObject({
  reason: longText(EVENT_LIMITS.cancellationReasonMin, EVENT_LIMITS.cancellationReasonMax),
});

export const versionBodySchema = z
  .strictObject({ expectedVersion: z.number().int().min(0).optional() })
  .optional()
  .transform((value) => value ?? {});
