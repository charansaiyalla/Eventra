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
