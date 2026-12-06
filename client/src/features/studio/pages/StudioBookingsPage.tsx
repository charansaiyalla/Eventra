import {
  BOOKING_STATUSES,
  PAYMENT_STATUSES,
  formatPaise,
  type BookingStatus,
  type PaymentStatus,
} from '@eventra/shared';
import { Search, Ticket } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { BOOKING_STATUS, PAYMENT_STATUS } from '@/features/checkout/labels';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';

import { useStudioBookings, type StudioBookingQuery } from '../api';

const ANY = 'any';

/** Organization-wide bookings with search and filters. */
export function StudioBookingsPage() {
  const org = useScopedOrganization();
  const [params, setParams] = useSearchParams();
  const status = params.get('status');
  const paymentStatus = params.get('payment');
  const query: StudioBookingQuery = {
    q: params.get('q') ?? '',
    status: BOOKING_STATUSES.includes(status as BookingStatus) ? (status as BookingStatus) : '',
    paymentStatus: PAYMENT_STATUSES.includes(paymentStatus as PaymentStatus)
      ? (paymentStatus as PaymentStatus)
      : '',
    eventId: params.get('event') ?? '',
    page: Math.max(1, Number(params.get('page')) || 1),
  };
  const [search, setSearch] = useState(query.q);
  const { data, isPending, error, refetch } = useStudioBookings(org.id, query);

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next);
  };

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Studio"
        title="Bookings"
        description="Every booking across your events. Open one for payments, refunds and tickets."
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <form
          className="flex flex-1 items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            update({ q: search.trim() });
          }}
        >
          <FormField label="Search" className="min-w-56 flex-1">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Reference, customer name or email"
            />
          </FormField>
          <Button type="submit" variant="secondary" size="icon" aria-label="Search bookings">
            <Search aria-hidden />
          </Button>
        </form>
        <Select
          value={query.status || ANY}
          onValueChange={(v) => update({ status: v === ANY ? '' : v })}
        >
          <SelectTrigger aria-label="Booking status" className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Any status</SelectItem>
            {BOOKING_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {BOOKING_STATUS[s].label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={query.paymentStatus || ANY}
          onValueChange={(v) => update({ payment: v === ANY ? '' : v })}
        >
          <SelectTrigger aria-label="Payment status" className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Any payment</SelectItem>
            {PAYMENT_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {PAYMENT_STATUS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Ticket}
          title="No bookings found"
          description={
            query.q || query.status || query.paymentStatus
              ? 'Try a different search or filter.'
              : 'Bookings appear here as customers check out.'
          }
        />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Booking</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Event</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((b) => (
                <TableRow key={b.id}>
                  <TableCell>
                    <Link to={b.id} className="font-mono text-sm hover:underline">
                      {b.reference}
                    </Link>
                    <span className="block text-xs text-muted">
                      {new Date(b.createdAt).toLocaleDateString()}
                    </span>
                  </TableCell>
                  <TableCell>
                    {b.customer.name}
                    <span className="block text-xs text-muted">{b.customer.email}</span>
                  </TableCell>
                  <TableCell className="text-sm">{b.event.title}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatPaise(b.total, b.currency)}
                    {b.refundedAmount > 0 && (
                      <span className="block text-xs text-muted">
                        −{formatPaise(b.refundedAmount, b.currency)} refunded
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={BOOKING_STATUS[b.status].variant}>
                      {BOOKING_STATUS[b.status].label}
                    </Badge>
                    {b.needsReview && (
                      <Badge variant="danger" className="ml-1">
                        Review
                      </Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pagination
            className="mt-6"
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={(next) => update({ page: String(next) })}
          />
        </>
      )}
    </PageContainer>
  );
}
