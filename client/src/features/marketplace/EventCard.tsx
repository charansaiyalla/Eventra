import type { PublicEventSummary } from '@eventra/shared';
import { BadgeCheck, MapPin, MonitorSmartphone } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

import { EventArtwork } from './EventArtwork';
import { locationLabel, priceLabel } from './labels';

function dateParts(iso: string, timeZone: string) {
  const date = new Date(iso);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-IN', { timeZone, ...options }).format(date);
  return {
    day: part({ day: 'numeric' }),
    month: part({ month: 'short' }).toUpperCase(),
    weekdayTime: `${part({ weekday: 'short' })} · ${part({ hour: 'numeric', minute: '2-digit' })}`,
  };
}

/** Public event card. `size="feature"` is the tall variant used in collages. */
export function EventCard({
  event,
  size = 'default',
  className,
  action,
}: {
  event: PublicEventSummary;
  size?: 'default' | 'feature';
  className?: string;
  /** Overlay control (e.g. wishlist heart); rendered outside the link so it stays a separate control. */
  action?: ReactNode;
}) {
  const date = dateParts(event.startsAt, event.timezone);
  return (
    <div className={cn('relative flex', className)}>
      <Link
        to={`/events/${event.slug}`}
        className="group relative flex flex-1 flex-col overflow-hidden rounded-card border border-border bg-surface transition-[border-color,transform] duration-200 hover:-translate-y-0.5 hover:border-border-strong focus-visible:outline-2 focus-visible:outline-accent"
      >
        <div
          className={cn(
            'relative overflow-hidden',
            size === 'feature' ? 'aspect-[4/5]' : 'aspect-[16/10]',
          )}
        >
          <EventArtwork
            title={event.title}
            src={event.coverImageUrl}
            className="size-full transition-transform duration-500 group-hover:scale-[1.03]"
          />
          <div className="absolute left-3 top-3 grid min-w-12 place-items-center rounded-md bg-black/70 px-2 py-1.5 text-center backdrop-blur-sm">
            <span className="font-heading text-lg font-semibold leading-none">{date.day}</span>
            <span className="text-[10px] font-medium tracking-widest text-accent">
              {date.month}
            </span>
          </div>
          {!event.available && event.priceFrom !== null && (
            <Badge variant="neutral" className="absolute bottom-3 left-3 bg-black/70">
              Not on sale
            </Badge>
          )}
          {size === 'feature' && (
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/95 via-black/60 to-transparent p-5 pt-20">
              {event.category && <p className="eyebrow mb-2 text-accent">{event.category.name}</p>}
              <h3 className="font-heading text-2xl font-semibold leading-tight">{event.title}</h3>
              <p className="mt-2 text-sm text-foreground/75">{locationLabel(event)}</p>
            </div>
          )}
        </div>
        {size === 'default' && (
          <div className="grid flex-1 gap-2 p-4">
            {event.category && <p className="eyebrow text-accent">{event.category.name}</p>}
            <h3 className="line-clamp-2 font-heading text-lg font-semibold leading-snug">
              {event.title}
            </h3>
            <p className="text-sm text-muted">{date.weekdayTime}</p>
            <p className="flex items-center gap-1.5 text-sm text-muted">
              {event.locationType === 'online' ? (
                <MonitorSmartphone className="size-3.5 shrink-0" aria-hidden />
              ) : (
                <MapPin className="size-3.5 shrink-0" aria-hidden />
              )}
              <span className="truncate">{locationLabel(event)}</span>
            </p>
            <div className="mt-auto flex items-center justify-between gap-3 pt-2">
              <span className="font-medium">{priceLabel(event)}</span>
              <span className="flex min-w-0 items-center gap-1 text-xs text-muted">
                <span className="truncate">{event.organizer.name}</span>
                {event.organizer.verified && (
                  <BadgeCheck
                    className="size-3.5 shrink-0 text-accent"
                    aria-label="Verified organizer"
                  />
                )}
              </span>
            </div>
          </div>
        )}
      </Link>
      {action && <div className="absolute right-3 top-3 z-10">{action}</div>}
    </div>
  );
}
