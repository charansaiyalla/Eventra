/** Icons a category may use (names of lucide icons the client maps explicitly). */
export const CATEGORY_ICONS = [
  'music',
  'mic',
  'drama',
  'trophy',
  'palette',
  'utensils',
  'laptop',
  'briefcase',
  'graduation-cap',
  'heart-pulse',
  'party-popper',
  'film',
  'baby',
  'landmark',
  'sparkles',
  'tent',
  'gamepad',
  'book-open',
  'camera',
  'dumbbell',
] as const;
export type CategoryIcon = (typeof CATEGORY_ICONS)[number];

/** Categories nest at most one level (Music → Concerts). */
export const MAX_CATEGORY_DEPTH = 2;

/** Hard upper bound for any public list page size. */
export const MAX_PAGE_SIZE = 50;

export const EVENT_SORTS = ['relevance', 'upcoming', 'recent', 'price_asc', 'price_desc'] as const;
export type EventSort = (typeof EVENT_SORTS)[number];
