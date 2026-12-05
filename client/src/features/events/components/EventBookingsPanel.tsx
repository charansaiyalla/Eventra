import { formatPaise, type OrganizerBooking, type PaginationMeta } from '@eventra/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Ticket } from 'lucide-react';
import { useState } from 'react';

import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { BOOKING_STATUS } from '@/features/checkout/labels';
import { IssueRefundDialog } from '@/features/refunds/IssueRefundDialog';
import { Button } from '@/components/ui/button';
import { requestEnvelope } from '@/lib/api/api-client';

/** Bookings for one event (booking.read). */
export function EventBookingsPanel({
  organizationId,
  eventId,
  canRefund = false,
}: {
  organizationId: string;
  eventId: string;
  canRefund?: boolean;
}) {
  const [page, setPage] = useState(1);
  const [refunding, setRefunding] = useState<OrganizerBooking | null>(null);
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ['organizations', organizationId, 'events', eventId, 'bookings', page],
    queryFn: async ({ signal }) => {
      const body = await requestEnvelope<OrganizerBooking[]>({
        method: 'GET',
        url: `/organizations/${organizationId}/events/${eventId}/bookings`,
        params: { page, limit: 20 },
        signal,
      });
      return { items: body.data, pagination: body.meta.pagination as PaginationMeta };
    },
    placeholderData: keepPreviousData,
  });

  return (
    <section aria-labelledby="bookings-heading" className="grid gap-4">
      <h3 id="bookings-heading" className="font-heading text-lg font-semibold">
        Bookings
      </h3>
      {isPending ? (
        <Skeleton className="h-24" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Ticket}
          title="No bookings yet"
          description="Bookings appear here as customers check out."
        />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Reference</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead className="hidden md:table-cell">Tickets</TableHead>
                <TableHead>Total</TableHead>
                <TableHead>Status</TableHead>
                {canRefund && (
                  <TableHead className="w-24">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((b) => (
                <TableRow key={b.id}>
                  <TableCell className="font-mono text-xs">{b.reference}</TableCell>
                  <TableCell>
                    <span className="grid">
                      <span>{b.customer.name}</span>
                      <span className="text-xs text-muted">{b.customer.email}</span>
                    </span>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{b.quantity}</TableCell>
                  <TableCell className="tabular-nums">{formatPaise(b.total, b.currency)}</TableCell>
                  <TableCell>
                    <Badge variant={BOOKING_STATUS[b.status].variant}>
                      {BOOKING_STATUS[b.status].label}
                    </Badge>
                  </TableCell>
                  {canRefund && (
                    <TableCell>
                      {(b.status === 'confirmed' || b.status === 'partially_refunded') &&
                        b.total > 0 && (
                          <Button size="sm" variant="ghost" onClick={() => setRefunding(b)}>
                            Refund
                          </Button>
                        )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pagination
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={setPage}
          />
        </>
      )}
      {refunding && (
        <IssueRefundDialog
          organizationId={organizationId}
          booking={refunding}
          onClose={() => setRefunding(null)}
        />
      )}
    </section>
  );
}
