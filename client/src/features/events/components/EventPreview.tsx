import type { OrganizerEvent } from '@eventra/shared';
import { CalendarDays, MapPin, MonitorSmartphone, Tag } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { formatEventDateTime } from '@/lib/zoned-time';

/** How the event will look to attendees (organizer preview; the public page reuses the same facts). */
export function EventPreview({ event }: { event: OrganizerEvent }) {
  const location = event.location;
  return (
    <article className="overflow-hidden rounded-card border border-border bg-surface">
      <div className="relative aspect-[21/9] bg-elevated">
        {event.coverImage?.url ? (
          <img
            src={event.coverImage.url}
            alt={event.coverImage.alt ?? ''}
            className="size-full object-cover"
          />
        ) : (
          <div
            aria-hidden
            className="size-full bg-[radial-gradient(120%_90%_at_10%_100%,rgb(240_82_50/0.45),transparent_60%),linear-gradient(150deg,#161616,#0b0b0b)]"
          />
        )}
      </div>
      <div className="grid gap-5 p-6 md:p-8">
        <div className="flex flex-wrap gap-2">
          {event.category && <Badge variant="accent">{event.category.name}</Badge>}
          {event.subcategory && <Badge variant="outline">{event.subcategory.name}</Badge>}
        </div>
        <h2 className="font-heading text-h1 font-semibold leading-tight">{event.title}</h2>
        {event.summary && <p className="text-lg text-muted">{event.summary}</p>}
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="flex gap-3">
            <CalendarDays className="mt-0.5 size-4 text-accent" aria-hidden />
            <div>
              <dt className="sr-only">When</dt>
              <dd>{formatEventDateTime(event.startsAt, event.timezone)}</dd>
              {event.endsAt && (
                <dd className="text-muted">
                  until {formatEventDateTime(event.endsAt, event.timezone)}
                </dd>
              )}
            </div>
          </div>
          <div className="flex gap-3">
            {location?.type === 'online' ? (
              <MonitorSmartphone className="mt-0.5 size-4 text-accent" aria-hidden />
            ) : (
              <MapPin className="mt-0.5 size-4 text-accent" aria-hidden />
            )}
            <div>
              <dt className="sr-only">Where</dt>
              <dd>
                {!location
                  ? 'Location to be announced'
                  : location.type === 'online'
                    ? `Online${location.onlinePlatform ? ` · ${location.onlinePlatform}` : ''}`
                    : location.formattedAddress}
              </dd>
              {location?.type === 'hybrid' && (
                <dd className="text-muted">
                  Also online{location.onlinePlatform ? ` · ${location.onlinePlatform}` : ''}
                </dd>
              )}
            </div>
          </div>
        </dl>
        {event.description && (
          <p className="whitespace-pre-line leading-relaxed text-foreground/90">
            {event.description}
          </p>
        )}
        {event.tags.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {event.tags.map((tag) => (
              <li key={tag}>
                <Badge variant="outline">
                  <Tag className="size-3" aria-hidden /> {tag}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        {(event.policies.ageLimit !== null ||
          event.policies.refundPolicyText ||
          event.policies.additionalInfo) && (
          <div className="grid gap-2 border-t border-border pt-5 text-sm">
            <h3 className="eyebrow">Good to know</h3>
            {event.policies.ageLimit !== null && <p>Age {event.policies.ageLimit}+</p>}
            {event.policies.refundPolicyText && (
              <p className="whitespace-pre-line">{event.policies.refundPolicyText}</p>
            )}
            {event.policies.additionalInfo && (
              <p className="whitespace-pre-line text-muted">{event.policies.additionalInfo}</p>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
