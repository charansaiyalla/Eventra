import { formatPaise, type Booking } from '@eventra/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, CircleCheck, MapPin } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';

import { PageContainer } from '@/components/common/page';
import { ErrorState, InlineAlert, PageLoader } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { getErrorMessage } from '@/lib/api/api-error';
import { formatEventDateTime } from '@/lib/zoned-time';

import { bookingsApi, checkoutKeys, useBooking } from '../api';
import { BOOKING_STATUS, PAYMENT_STATUS } from '../labels';

export function BookingBreakdown({ booking }: { booking: Booking }) {
  const p = booking.pricing;
  return (
    <Card>
      <CardContent className="grid gap-3 text-sm">
        <h2 className="font-heading text-lg font-semibold">Order</h2>
        <ul className="grid gap-2">
          {booking.items.map((item) => (
            <li key={item.ticketTypeId} className="flex justify-between gap-3">
              <span>
                {item.quantity} × {item.ticketName}
                <span className="block text-xs text-muted">
                  {formatPaise(item.unitPrice, p.currency)} each
                </span>
              </span>
              <span className="tabular-nums">{formatPaise(item.subtotal, p.currency)}</span>
            </li>
          ))}
        </ul>
        <dl className="grid gap-1.5 border-t border-border pt-3">
          <div className="flex justify-between">
            <dt className="text-muted">Subtotal</dt>
            <dd className="tabular-nums">{formatPaise(p.subtotal, p.currency)}</dd>
          </div>
          {p.discount > 0 && (
            <div className="flex justify-between text-success">
              <dt>Discount{p.coupon ? ` (${p.coupon.code})` : ''}</dt>
              <dd className="tabular-nums">−{formatPaise(p.discount, p.currency)}</dd>
            </div>
          )}
          {p.tax > 0 && (
            <div className="flex justify-between">
              <dt className="text-muted">Tax</dt>
              <dd className="tabular-nums">{formatPaise(p.tax, p.currency)}</dd>
            </div>
          )}
          <div className="flex justify-between font-medium">
            <dt>Total</dt>
            <dd className="font-heading text-lg tabular-nums">
              {formatPaise(p.total, p.currency)}
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

/** Booking status for the customer. Payment actions are added by the payments module. */
export function BookingDetailPage({
  paymentPanel,
}: {
  paymentPanel?: (booking: Booking) => React.ReactNode;
}) {
  const { bookingId = '' } = useParams();
  const { data: booking, isPending, error, refetch } = useBooking(bookingId);
  const queryClient = useQueryClient();
  const cancel = useMutation({
    mutationFn: () => bookingsApi.cancel(bookingId),
    onSuccess: (updated) => {
      queryClient.setQueryData(checkoutKeys.booking(bookingId), updated);
      void queryClient.invalidateQueries({ queryKey: ['bookings', 'list'] });
      toast.success('Booking cancelled');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (isPending) return <PageLoader label="Loading booking" />;
  if (error) {
    return (
      <PageContainer>
        <ErrorState error={error} title="Booking not found" onRetry={() => void refetch()} />
      </PageContainer>
    );
  }
  const status = BOOKING_STATUS[booking.status];
  const unpaid = booking.status === 'pending_payment' || booking.status === 'payment_failed';

  return (
    <PageContainer className="max-w-3xl">
      <div className="mb-6 grid gap-3">
        <p className="eyebrow">Booking {booking.reference}</p>
        <h1 className="text-h2">{booking.event.title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={status.variant}>{status.label}</Badge>
          <span className="text-sm text-muted">{PAYMENT_STATUS[booking.paymentStatus]}</span>
        </div>
      </div>

      <div className="grid gap-6">
        {booking.status === 'confirmed' && (
          <InlineAlert variant="success" title="You're going!">
            <span className="inline-flex items-center gap-1.5">
              <CircleCheck className="size-4" aria-hidden /> Booking {booking.reference} is
              confirmed.
            </span>
          </InlineAlert>
        )}
        {booking.status === 'expired' && (
          <InlineAlert variant="info" title="This booking expired">
            It wasn't paid in time and the tickets were released.{' '}
            <Link to={`/events/${booking.event.slug}`} className="underline">
              Book again
            </Link>
          </InlineAlert>
        )}

        <Card>
          <CardContent className="grid gap-1 text-sm">
            <p className="flex items-center gap-2">
              <CalendarDays className="size-4 text-accent" aria-hidden />{' '}
              {formatEventDateTime(booking.event.startsAt, booking.event.timezone)}
            </p>
            {(booking.event.venueName || booking.event.city) && (
              <p className="flex items-center gap-2 text-muted">
                <MapPin className="size-4 text-accent" aria-hidden />{' '}
                {[booking.event.venueName, booking.event.city].filter(Boolean).join(', ')}
              </p>
            )}
          </CardContent>
        </Card>

        <BookingBreakdown booking={booking} />

        {paymentPanel?.(booking)}

        {unpaid && (
          <div className="flex justify-end">
            <Button variant="ghost" loading={cancel.isPending} onClick={() => cancel.mutate()}>
              Cancel booking
            </Button>
          </div>
        )}
      </div>
    </PageContainer>
  );
}
