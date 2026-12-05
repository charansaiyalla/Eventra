import { formatPaise, type PublicEventDetail, type PublicEventSummary } from '@eventra/shared';

export function priceLabel(
  event: Pick<PublicEventSummary, 'priceFrom' | 'priceTo' | 'currency'>,
): string {
  if (event.priceFrom === null) return 'Tickets soon';
  if (event.priceFrom === 0 && (event.priceTo ?? 0) === 0) return 'Free';
  if (event.priceFrom === 0) return 'Free – ' + formatPaise(event.priceTo!, event.currency);
  return `From ${formatPaise(event.priceFrom, event.currency)}`;
}

export function locationLabel(
  event: Pick<PublicEventSummary, 'locationType' | 'city' | 'venueName'>,
): string {
  if (event.locationType === 'online') return 'Online';
  const place = [event.venueName, event.city].filter(Boolean).join(', ');
  return event.locationType === 'hybrid' ? `${place} + online` : place;
}

/** Map link from coordinates when known, else the address (no geocoding performed). */
export function mapUrl(location: PublicEventDetail['location']): string | null {
  if (location.type === 'online') return null;
  const query = location.coordinates
    ? `${location.coordinates.latitude},${location.coordinates.longitude}`
    : location.formattedAddress;
  return query
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`
    : null;
}

/** "Full refund up to 5 days before · 50% up to 24 hours before", or why not. */
export function refundPolicySummary(rules: PublicEventDetail['policies']['refundRules']): string {
  if (!rules.allowCancellation || rules.tiers.length === 0) {
    return "Customer cancellations aren't offered. You'll get a full refund if the event is cancelled.";
  }
  const when = (hours: number) =>
    hours % 24 === 0 && hours >= 48 ? `${hours / 24} days` : `${hours} hours`;
  const parts = rules.tiers.map(
    (t) =>
      `${t.refundBps === 10_000 ? 'Full refund' : `${t.refundBps / 100}% refund`} if you cancel at least ${when(t.hoursBeforeStart)} before`,
  );
  return `${parts.join(' · ')}.${rules.requiresApproval ? ' Requests are reviewed by the organizer.' : ''}`;
}
