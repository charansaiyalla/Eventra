/** Money is always integer paise (1 INR = 100 paise). Never floats. */
export const SUPPORTED_CURRENCIES = ['INR'] as const;
export type Currency = (typeof SUPPORTED_CURRENCIES)[number];

export const TICKET_KINDS = [
  'general',
  'early_bird',
  'vip',
  'student',
  'group',
  'complimentary',
  'other',
] as const;
export type TicketKind = (typeof TICKET_KINDS)[number];

export const TICKET_STATUSES = ['active', 'inactive'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_VISIBILITIES = ['visible', 'hidden'] as const;
export type TicketVisibility = (typeof TICKET_VISIBILITIES)[number];

export const TICKET_LIMITS = {
  maxTypesPerEvent: 20,
  /** ₹10,00,000 */
  maxPricePaise: 100_000_000,
  /** Paid tickets cost at least ₹1 (payment provider minimum). */
  minPaidPricePaise: 100,
  maxCapacity: 1_000_000,
  maxPerOrder: 50,
} as const;

/** Why a ticket type can't be bought right now (null = on sale). */
export type TicketSaleState =
  'on_sale' | 'not_started' | 'ended' | 'sold_out' | 'inactive' | 'event_unavailable';

/** "₹1,499.50" — display only; arithmetic stays in integer paise. */
export function formatPaise(paise: number, currency: string = 'INR'): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

/**
 * Parses a rupee amount typed by a person ("1499", "1,499.5") into integer
 * paise using string arithmetic only. Returns null for anything invalid.
 */
export function parseRupeesToPaise(input: string): number | null {
  const cleaned = input.trim().replace(/[,\s₹]/g, '');
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;
  const rupees = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(2, '0'));
  const paise = rupees * 100 + fraction;
  return Number.isSafeInteger(paise) ? paise : null;
}
