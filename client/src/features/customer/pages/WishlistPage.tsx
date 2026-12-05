import type { WishlistItem } from '@eventra/shared';
import { CalendarHeart, Trash2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { EventCard } from '@/features/marketplace/EventCard';
import { getErrorMessage } from '@/lib/api/api-error';
import { cn } from '@/lib/utils';

import { useToggleWishlist, useWishlist } from '../api';

const STATE_LABEL: Record<Exclude<WishlistItem['state'], 'upcoming'>, string> = {
  ended: 'This event has ended',
  cancelled: 'This event was cancelled',
  unavailable: 'No longer available',
};

export function WishlistPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data, isPending, error, refetch, isPlaceholderData } = useWishlist(page);
  const toggle = useToggleWishlist();
  const remove = (item: WishlistItem) =>
    toggle.mutate(
      { eventId: item.eventId, saved: false },
      {
        onSuccess: () => toast.success('Removed'),
        onError: (e) => toast.error(getErrorMessage(e)),
      },
    );

  return (
    <PageContainer>
      <PageHeader eyebrow="My account" title="Wishlist" description="Events you saved for later." />
      {isPending ? (
        <Skeleton className="h-72" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={CalendarHeart}
          title="Your wishlist is empty"
          description="Tap the heart on any event to save it here."
          action={
            <Button asChild variant="outline">
              <Link to="/events">Explore events</Link>
            </Button>
          }
        />
      ) : (
        <>
          <ul
            className={cn(
              'grid gap-5 sm:grid-cols-2 lg:grid-cols-3',
              isPlaceholderData && 'opacity-60',
            )}
          >
            {data.items.map((item) => (
              <li key={item.eventId} className="relative">
                {item.state === 'upcoming' && item.event ? (
                  <EventCard event={item.event} />
                ) : (
                  <div className="grid h-full content-start gap-2 rounded-card border border-dashed border-border p-5">
                    <Badge variant={item.state === 'cancelled' ? 'danger' : 'neutral'}>
                      {STATE_LABEL[item.state as keyof typeof STATE_LABEL]}
                    </Badge>
                    {item.slug ? (
                      <Link
                        to={`/events/${item.slug}`}
                        className="font-heading text-lg font-semibold hover:underline"
                      >
                        {item.title}
                      </Link>
                    ) : (
                      <p className="font-heading text-lg font-semibold">{item.title}</p>
                    )}
                  </div>
                )}
                <Button
                  variant="secondary"
                  size="icon-sm"
                  className="absolute right-3 top-3"
                  aria-label={`Remove ${item.title} from wishlist`}
                  disabled={toggle.isPending}
                  onClick={() => remove(item)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
          <Pagination
            className="mt-8"
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={(next) => setParams({ page: String(next) })}
          />
        </>
      )}
    </PageContainer>
  );
}
