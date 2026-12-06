import { formatPaise } from '@eventra/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Download, MapPin, Printer, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';

import { PageContainer } from '@/components/common/page';
import { ErrorState, InlineAlert, PageLoader } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { getErrorMessage } from '@/lib/api/api-error';
import { formatEventDateTime } from '@/lib/zoned-time';

import { myTicketKeys, myTicketsApi, useMyTicket, useTicketQr } from '../api';
import { TICKET_STATUS } from '../labels';

/** One ticket: the scannable code (valid tickets only), details, PDF and print. */
export function TicketDetailPage() {
  const { ticketRef = '' } = useParams();
  const { data: ticket, isPending, error, refetch } = useMyTicket(ticketRef);
  const valid = ticket?.status === 'valid';
  const qr = useTicketQr(ticketRef, valid);
  const queryClient = useQueryClient();
  const [downloading, setDownloading] = useState(false);

  const regenerate = useMutation({
    mutationFn: () => myTicketsApi.regenerateQr(ticketRef),
    onSuccess: (fresh) => {
      queryClient.setQueryData(myTicketKeys.qr(ticketRef), fresh);
      toast.success('Code refreshed');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (isPending) return <PageLoader label="Loading ticket" />;
  if (error) {
    return (
      <PageContainer>
        <ErrorState error={error} title="Ticket not found" onRetry={() => void refetch()} />
      </PageContainer>
    );
  }
  const status = TICKET_STATUS[ticket.status];
  const where = ticket.event.online
    ? (ticket.event.address ?? 'Online')
    : [ticket.event.venueName, ticket.event.address].filter(Boolean).join(' · ');

  const download = async () => {
    setDownloading(true);
    try {
      await myTicketsApi.downloadTicket(ticket);
    } catch (e) {
      toast.error(getErrorMessage(e));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <PageContainer className="max-w-2xl print:max-w-none">
      <div className="mb-6 grid gap-2">
        <p className="eyebrow">Ticket {ticket.sequence}</p>
        <h1 className="text-h2">{ticket.event.title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={status.variant}>{status.label}</Badge>
          <span className="text-sm text-muted">{ticket.ticketName}</span>
        </div>
      </div>

      <div className="grid gap-6">
        {!valid && (
          <InlineAlert variant={ticket.status === 'used' ? 'info' : 'warning'} title={status.label}>
            {status.help}
            {ticket.revocationReason && <> Reason: {ticket.revocationReason}</>}
          </InlineAlert>
        )}

        <Card>
          <CardContent className="grid justify-items-center gap-3 py-6">
            {valid ? (
              qr.isPending ? (
                <Skeleton className="size-64" />
              ) : qr.error ? (
                <ErrorState
                  error={qr.error}
                  title="Couldn't load the code"
                  onRetry={() => void qr.refetch()}
                />
              ) : (
                <img
                  src={qr.data.qrDataUrl}
                  alt={`QR code for ticket ${ticket.ticketId}`}
                  className="size-64 rounded-lg bg-white p-2"
                />
              )
            ) : (
              <div className="grid size-64 place-items-center rounded-lg border border-dashed border-border text-center text-sm text-muted">
                No scannable code
              </div>
            )}
            <p className="font-mono text-lg tracking-wider">{ticket.ticketId}</p>
            {valid && (
              <p className="max-w-sm text-center text-xs text-muted">
                Each code admits one person once. Don&apos;t share screenshots: anyone holding the
                code can use it. Scanning needs the venue to be online.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="grid gap-2 text-sm">
            <p className="flex items-center gap-2">
              <CalendarDays className="size-4 text-accent" aria-hidden />
              {ticket.event.startsAt
                ? formatEventDateTime(ticket.event.startsAt, ticket.event.timezone)
                : 'Date to be announced'}
            </p>
            {where && (
              <p className="flex items-center gap-2 text-muted">
                <MapPin className="size-4 text-accent" aria-hidden />
                {where}
              </p>
            )}
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-border pt-3">
              <dt className="text-muted">Holder</dt>
              <dd>{ticket.holderName}</dd>
              <dt className="text-muted">Price</dt>
              <dd className="tabular-nums">
                {ticket.price === 0 ? 'Free' : formatPaise(ticket.price, ticket.currency)}
              </dd>
              <dt className="text-muted">Booking</dt>
              <dd>
                <Link
                  to={`/account/bookings/${ticket.bookingId}`}
                  className="underline print:no-underline"
                >
                  {ticket.bookingReference}
                </Link>
              </dd>
              {ticket.checkedInAt && (
                <>
                  <dt className="text-muted">Checked in</dt>
                  <dd>{formatEventDateTime(ticket.checkedInAt, ticket.event.timezone)}</dd>
                </>
              )}
            </dl>
          </CardContent>
        </Card>

        <div className="flex flex-wrap justify-end gap-2 print:hidden">
          {valid && (
            <Button
              variant="ghost"
              loading={regenerate.isPending}
              onClick={() => regenerate.mutate()}
            >
              <RefreshCw aria-hidden /> Refresh code
            </Button>
          )}
          <Button variant="outline" onClick={() => window.print()}>
            <Printer aria-hidden /> Print
          </Button>
          <Button loading={downloading} onClick={() => void download()}>
            <Download aria-hidden /> Download PDF
          </Button>
        </div>
      </div>
    </PageContainer>
  );
}
