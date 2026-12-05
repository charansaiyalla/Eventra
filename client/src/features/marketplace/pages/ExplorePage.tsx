import { CalendarSearch, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { usePublicCategories } from '@/features/catalog/api';

import { useUpcomingEvents } from '../api';
import { EventCard } from '../EventCard';

/** Upcoming public events, optionally narrowed to a city and/or category from the URL. */
export function ExplorePage() {
  const [params] = useSearchParams();
  const city = params.get('city') ?? undefined;
  const category = params.get('category') ?? undefined;
  const { data, isPending, error, refetch } = useUpcomingEvents({ city, category, limit: 48 });
  const categories = usePublicCategories();
  const categoryName = categories.data
    ?.flatMap((c) => [c, ...c.children])
    .find((c) => c.slug === category)?.name;
  const without = (key: string) => {
    const next = new URLSearchParams(params);
    next.delete(key);
    const qs = next.toString();
    return qs ? `/events?${qs}` : '/events';
  };

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Explore"
        title={categoryName ?? (city ? `Events in ${city}` : 'Upcoming events')}
        description="Everything on sale, soonest first."
      />
      {(city || category) && (
        <div className="mb-6 flex flex-wrap gap-2">
          {city && (
            <Badge variant="accent">
              {city}
              <Link to={without('city')} aria-label={`Remove city ${city}`}>
                <X className="size-3" aria-hidden />
              </Link>
            </Badge>
          )}
          {category && (
            <Badge variant="accent">
              {categoryName ?? category}
              <Link to={without('category')} aria-label="Remove category filter">
                <X className="size-3" aria-hidden />
              </Link>
            </Badge>
          )}
        </div>
      )}
      {isPending ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-80" />
          ))}
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.length === 0 ? (
        <EmptyState
          icon={CalendarSearch}
          title="Nothing scheduled here yet"
          description="Try another city or category."
          action={
            <Button asChild variant="outline">
              <Link to="/events">See all events</Link>
            </Button>
          }
        />
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {data.map((event) => (
            <EventCard key={event.id} event={event} />
          ))}
        </div>
      )}
    </PageContainer>
  );
}
