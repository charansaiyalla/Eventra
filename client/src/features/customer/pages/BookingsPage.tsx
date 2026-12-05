import { formatPaise } from '@eventra/shared';
import { Ticket } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { useBookings } from '@/features/checkout/api';
import { BOOKING_STATUS } from '@/features/checkout/labels';
import { formatEventDateTime } from '@/lib/zoned-time';

/** The customer's real booking history (newest first). */
export function BookingsPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data, isPending, error, refetch } = useBookings(page);

  return (
    <PageContainer>
      <PageHeader
        eyebrow="My account"
        title="Bookings"
        description="Your tickets and booking history."
      />
      {isPending ? (
        <Skeleton className="h-48" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Ticket}
          title="No bookings yet"
          description="Book tickets for an event and they'll appear here with their status."
          action={
            <Button asChild variant="outline">
              <Link to="/events">Explore events</Link>
            </Button>
          }
        />
      ) : (
        <>
          <ul className="grid gap-3">
            {data.items.map((booking) => {
              const status = BOOKING_STATUS[booking.status];
              return (
                <li key={booking.id}>
                  <Link
                    to={`/account/bookings/${booking.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border p-4 transition-colors hover:border-border-strong"
                  >
                    <span className="grid gap-0.5">
                      <span className="font-medium">{booking.event.title}</span>
                      <span className="text-sm text-muted">
                        {formatEventDateTime(booking.event.startsAt, booking.event.timezone)} ·{' '}
                        {booking.reference}
                      </span>
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="text-sm tabular-nums">
                        {booking.quantity} × ·{' '}
                        {formatPaise(booking.pricing.total, booking.pricing.currency)}
                      </span>
                      <Badge variant={status.variant}>{status.label}</Badge>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <Pagination
            className="mt-6"
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={(next) => setParams({ page: String(next) })}
          />
        </>
      )}
    </PageContainer>
  );
}
