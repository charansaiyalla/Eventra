import { formatPaise } from '@eventra/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, MapPin, TimerOff } from 'lucide-react';
import { useCallback } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';

import { PageContainer } from '@/components/common/page';
import { EmptyState, ErrorState, InlineAlert, PageLoader } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { EventArtwork } from '@/features/marketplace/EventArtwork';
import { getErrorMessage } from '@/lib/api/api-error';
import { formatEventDateTime } from '@/lib/zoned-time';

import { checkoutKeys, reservationsApi, useReservation } from '../api';
import { CheckoutPayment } from '../CheckoutPayment';
import { Countdown } from '../Countdown';

/** The customer's hold: what is reserved, for how long, and the way forward. */
export function CheckoutPage() {
  const { groupId = '' } = useParams();
  const { data: group, isPending, error, refetch } = useReservation(groupId);
  const queryClient = useQueryClient();
  // When the countdown hits zero, ask the server (it expires the hold and says so).
  const onExpire = useCallback(() => void refetch(), [refetch]);

  const cancel = useMutation({
    mutationFn: () => reservationsApi.cancel(groupId),
    onSuccess: (updated) => {
      queryClient.setQueryData(checkoutKeys.reservation(groupId), updated);
      toast.success('Tickets released');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (isPending) return <PageLoader label="Loading your reservation" />;
  if (error) {
    return (
      <PageContainer>
        <ErrorState error={error} title="Reservation not found" onRetry={() => void refetch()} />
      </PageContainer>
    );
  }

  const eventLink = `/events/${group.event.slug}`;

  return (
    <PageContainer className="max-w-3xl">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="eyebrow mb-2">Checkout</p>
          <h1 className="text-h2">Your tickets</h1>
        </div>
        {group.status === 'active' && (
          <Countdown
            key={group.serverTime}
            expiresAt={group.expiresAt}
            serverTime={group.serverTime}
            onExpire={onExpire}
          />
        )}
      </div>

      {group.status === 'expired' && (
        <EmptyState
          icon={TimerOff}
          title="Your hold expired"
          description="The tickets were released so others could buy them. They may still be available."
          action={
            <Button asChild variant="primary">
              <Link to={eventLink}>Select tickets again</Link>
            </Button>
          }
        />
      )}
      {group.status === 'cancelled' && (
        <InlineAlert variant="info" title="This reservation was cancelled" className="mb-6">
          The tickets have been released.{' '}
          <Link to={eventLink} className="underline">
            Back to the event
          </Link>
        </InlineAlert>
      )}
      {group.status === 'confirmed' && (
        <InlineAlert variant="success" title="Booked" className="mb-6">
          These tickets are yours.{' '}
          {group.bookingId && (
            <Link to={`/account/bookings/${group.bookingId}`} className="underline">
              View booking
            </Link>
          )}
        </InlineAlert>
      )}

      {group.status !== 'expired' && (
        <div className="grid gap-6">
          <Card>
            <CardContent className="flex gap-4">
              <EventArtwork
                title={group.event.title}
                src={group.event.coverImageUrl}
                className="h-20 w-32 shrink-0 rounded-md"
              />
              <div className="grid content-start gap-1">
                <Link to={eventLink} className="font-heading text-lg font-semibold hover:underline">
                  {group.event.title}
                </Link>
                <p className="flex items-center gap-1.5 text-sm text-muted">
                  <CalendarDays className="size-3.5" aria-hidden />{' '}
                  {formatEventDateTime(group.event.startsAt, group.event.timezone)}
                </p>
                {(group.event.venueName || group.event.city) && (
                  <p className="flex items-center gap-1.5 text-sm text-muted">
                    <MapPin className="size-3.5" aria-hidden />{' '}
                    {[group.event.venueName, group.event.city].filter(Boolean).join(', ')}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="grid gap-3">
              <h2 className="font-heading text-lg font-semibold">Order summary</h2>
              <ul className="grid gap-2">
                {group.items.map((item) => (
                  <li key={item.reservationId} className="flex justify-between gap-3 text-sm">
                    <span>
                      {item.quantity} × {item.ticketName}
                      <span className="block text-xs text-muted">
                        {formatPaise(item.unitPrice, group.currency)} each
                      </span>
                    </span>
                    <span className="tabular-nums">
                      {formatPaise(item.totalAmount, group.currency)}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="flex justify-between border-t border-border pt-3 font-medium">
                <span>Total</span>
                <span className="font-heading text-xl tabular-nums">
                  {formatPaise(group.totalAmount, group.currency)}
                </span>
              </div>
              <p className="text-xs text-muted">Prices are fixed for this reservation.</p>
            </CardContent>
          </Card>

          {group.status === 'active' && <CheckoutPayment group={group} />}

          {group.status === 'active' && (
            <div className="flex flex-wrap justify-end gap-3">
              <Button variant="ghost" loading={cancel.isPending} onClick={() => cancel.mutate()}>
                Release tickets
              </Button>
            </div>
          )}
        </div>
      )}
    </PageContainer>
  );
}
