import { formatPaise } from '@eventra/shared';
import { Sparkles } from 'lucide-react';
import { Link } from 'react-router';

import { formatEventDateTime } from '@/lib/zoned-time';

import { useRecommendations } from './api';

/** "Recommended for you" with a short reason per event. Renders nothing when there's nothing to show. */
export function RecommendedEvents({ title = 'Recommended for you' }: { title?: string }) {
  const { data } = useRecommendations();
  if (!data || data.length === 0) return null;
  return (
    <section aria-labelledby="recommended-heading" className="grid gap-3">
      <h2 id="recommended-heading" className="flex items-center gap-2 text-h3">
        <Sparkles className="size-4 text-accent" aria-hidden /> {title}
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {data.slice(0, 8).map((e) => (
          <li key={e.id}>
            <Link
              to={`/events/${e.slug}`}
              className="grid h-full gap-2 overflow-hidden rounded-card border border-border hover:border-border-strong"
            >
              {e.coverImageUrl ? (
                <img
                  src={e.coverImageUrl}
                  alt=""
                  loading="lazy"
                  className="aspect-video w-full object-cover"
                />
              ) : (
                <div className="aspect-video w-full bg-surface-raised" aria-hidden />
              )}
              <div className="grid gap-1 p-3 pt-0">
                <span className="font-medium">{e.title}</span>
                <span className="text-xs text-muted">
                  {e.startsAt ? formatEventDateTime(e.startsAt, e.timezone) : 'Date TBA'}
                  {e.city && ` · ${e.city}`}
                </span>
                {e.priceFrom !== null && (
                  <span className="text-xs">
                    {e.priceFrom === 0 ? 'Free' : `From ${formatPaise(e.priceFrom, e.currency)}`}
                  </span>
                )}
                <span className="text-xs text-accent">{e.reasons[0]}</span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
