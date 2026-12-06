import type { Booking } from '@eventra/shared';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { getErrorMessage } from '@/lib/api/api-error';

import { myTicketsApi, useBookingTickets } from './api';
import { TicketCard } from './TicketCard';

const HAS_TICKETS = new Set([
  'confirmed',
  'partially_refunded',
  'refund_pending',
  'refunded',
  'cancelled',
]);

/** The booking's issued tickets, with a "download all" PDF. */
export function BookingTicketsPanel({ booking }: { booking: Booking }) {
  const enabled = HAS_TICKETS.has(booking.status) && booking.confirmedAt !== null;
  const { data, isPending, error } = useBookingTickets(booking.id, enabled);
  const [downloading, setDownloading] = useState(false);
  if (!enabled) return null;

  const download = async () => {
    setDownloading(true);
    try {
      await myTicketsApi.downloadBooking(booking.id, booking.reference);
    } catch (e) {
      toast.error(getErrorMessage(e));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Card id="tickets">
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-lg font-semibold">Tickets</h2>
          {data && data.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              loading={downloading}
              onClick={() => void download()}
            >
              <Download aria-hidden /> Download all (PDF)
            </Button>
          )}
        </div>
        {isPending ? (
          <Skeleton className="h-20" />
        ) : error ? (
          <p className="text-sm text-danger">{getErrorMessage(error)}</p>
        ) : data.length === 0 ? (
          <p className="text-sm text-muted">
            Your tickets are being issued. They&apos;ll appear here in a moment.
          </p>
        ) : (
          <ul className="grid gap-2">
            {data.map((ticket) => (
              <li key={ticket.id}>
                <TicketCard ticket={ticket} />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
