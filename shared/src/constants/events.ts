/** Event lifecycle. Documented in docs/events.md. */
export const EVENT_STATUSES = ['draft', 'published', 'cancelled', 'archived'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

/**
 * Allowed transitions. `published -> draft` is "unpublish" and is refused once
 * anything has been sold; cancelled and archived events are read-only.
 */
export const EVENT_TRANSITIONS: Record<EventStatus, readonly EventStatus[]> = {
  draft: ['published', 'archived'],
  published: ['draft', 'cancelled', 'archived'],
  cancelled: ['archived'],
  archived: [],
};

export const EVENT_VISIBILITIES = ['public', 'unlisted'] as const;
export type EventVisibility = (typeof EVENT_VISIBILITIES)[number];

export const EVENT_LIMITS = {
  titleMin: 3,
  titleMax: 120,
  summaryMax: 280,
  descriptionMax: 10_000,
  /** Minimum description length required to publish. */
  descriptionMinToPublish: 30,
  tagsMax: 10,
  tagMax: 30,
  cancellationReasonMin: 10,
  cancellationReasonMax: 1000,
  /** Longest single event (multi-day festivals). */
  maxDurationDays: 30,
} as const;

/** Which edits a status allows. Published events can be edited; cancelled/archived are read-only. */
export const EDITABLE_EVENT_STATUSES: readonly EventStatus[] = ['draft', 'published'];
