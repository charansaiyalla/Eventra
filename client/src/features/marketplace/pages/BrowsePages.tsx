import { MapPin, Shapes } from 'lucide-react';
import { Link } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Skeleton } from '@/components/ui/skeleton';
import { usePublicCategories } from '@/features/catalog/api';
import { CategoryIcon } from '@/features/catalog/CategoryIcon';

import { useMarketplaceCities } from '../api';

export function CategoriesPage() {
  const { data, isPending, error, refetch } = usePublicCategories();
  return (
    <PageContainer>
      <PageHeader eyebrow="Browse" title="Categories" description="Find events by what you love." />
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.length === 0 ? (
        <EmptyState
          icon={Shapes}
          title="No categories yet"
          description="Categories appear once the platform team adds them."
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((category) => (
            <li key={category.id} className="grid gap-3 rounded-card border border-border p-5">
              <Link
                to={`/events?category=${category.slug}`}
                className="group flex items-center gap-3"
              >
                <span className="grid size-11 place-items-center rounded-md bg-accent-soft text-accent">
                  <CategoryIcon icon={category.icon} className="size-5" />
                </span>
                <span>
                  <span className="block font-heading text-lg font-semibold group-hover:underline">
                    {category.name}
                  </span>
                  {category.description && (
                    <span className="block text-sm text-muted">{category.description}</span>
                  )}
                </span>
              </Link>
              {category.children.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                  {category.children.map((child) => (
                    <li key={child.id}>
                      <Link
                        to={`/events?category=${child.slug}`}
                        className="inline-block rounded-full border border-border px-3 py-1 text-sm text-muted transition-colors hover:text-foreground"
                      >
                        {child.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </PageContainer>
  );
}

export function CitiesPage() {
  const { data, isPending, error, refetch } = useMarketplaceCities();
  return (
    <PageContainer>
      <PageHeader
        eyebrow="Discover"
        title="Cities"
        description="Where events are happening right now."
      />
      {isPending ? (
        <Skeleton className="h-48" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.length === 0 ? (
        <EmptyState
          icon={MapPin}
          title="No cities yet"
          description="Cities appear as events are published."
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {data.map((city) => (
            <li key={city.cityKey}>
              <Link
                to={`/events?city=${encodeURIComponent(city.city)}`}
                className="flex items-center justify-between rounded-card border border-border p-5 transition-colors hover:border-accent/60"
              >
                <span className="flex items-center gap-2 font-heading text-lg font-semibold">
                  <MapPin className="size-4 text-accent" aria-hidden /> {city.city}
                </span>
                <span className="text-sm text-muted">
                  {city.eventCount} event{city.eventCount === 1 ? '' : 's'}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PageContainer>
  );
}
