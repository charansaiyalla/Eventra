import { formatPaise, parseRupeesToPaise } from '@eventra/shared';
import { describe, expect, it } from 'vitest';

import { effectiveWindow, saleState } from '../../src/modules/tickets/sale-window.js';

const NOW = new Date('2026-12-10T10:00:00Z');
const event = {
  status: 'published',
  endsAt: new Date('2026-12-20T18:00:00Z'),
  salesStartAt: new Date('2026-12-01T00:00:00Z'),
  salesEndAt: null,
};
const ticket = {
  status: 'active',
  visibility: 'visible',
  availableQuantity: 5,
  salesStartAt: null,
  salesEndAt: null,
};

describe('ticket sale state', () => {
  it('uses the narrowest window and closes at the event end', () => {
    expect(
      effectiveWindow(event, {
        ...ticket,
        salesStartAt: new Date('2026-12-05T00:00:00Z'),
        salesEndAt: null,
      }),
    ).toEqual({ start: new Date('2026-12-05T00:00:00Z'), end: event.endsAt });
  });

  it('reports why a ticket is not purchasable', () => {
    expect(saleState(event, ticket, NOW)).toBe('on_sale');
    expect(saleState({ ...event, status: 'draft' }, ticket, NOW)).toBe('event_unavailable');
    expect(saleState({ ...event, status: 'cancelled' }, ticket, NOW)).toBe('event_unavailable');
    expect(saleState(event, { ...ticket, status: 'inactive' }, NOW)).toBe('inactive');
    expect(saleState(event, { ...ticket, visibility: 'hidden' }, NOW)).toBe('inactive');
    expect(
      saleState(event, { ...ticket, salesStartAt: new Date('2026-12-11T00:00:00Z') }, NOW),
    ).toBe('not_started');
    expect(saleState(event, { ...ticket, salesEndAt: new Date('2026-12-09T00:00:00Z') }, NOW)).toBe(
      'ended',
    );
    expect(saleState(event, { ...ticket, availableQuantity: 0 }, NOW)).toBe('sold_out');
    expect(saleState(event, ticket, new Date('2026-12-20T18:00:00Z'))).toBe('ended');
  });
});

describe('money helpers', () => {
  it('parses rupees into integer paise without floating point', () => {
    expect(parseRupeesToPaise('1499')).toBe(149_900);
    expect(parseRupeesToPaise('1,499.5')).toBe(149_950);
    expect(parseRupeesToPaise('₹ 0.29')).toBe(29);
    expect(parseRupeesToPaise('0.1')).toBe(10);
    expect(parseRupeesToPaise('19.999')).toBeNull();
    expect(parseRupeesToPaise('-5')).toBeNull();
    expect(parseRupeesToPaise('abc')).toBeNull();
  });

  it('formats paise for display', () => {
    expect(formatPaise(149_900)).toBe('₹1,499');
    expect(formatPaise(149_950)).toBe('₹1,499.50');
    expect(formatPaise(0)).toBe('₹0');
  });
});
