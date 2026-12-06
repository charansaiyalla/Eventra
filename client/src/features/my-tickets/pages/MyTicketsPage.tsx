import { MY_TICKET_FILTERS, type MyTicketFilter } from '@eventra/shared';
import { Ticket } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

import { useMyTickets } from '../api';
import { TICKET_FILTER_LABELS } from '../labels';
import { TicketCard } from '../TicketCard';

const EMPTY: Record<MyTicketFilter, string> = {
  upcoming: 'Tickets for events you have booked will appear here.',
  past: 'Tickets for events that have ended appear here.',
  used: 'Tickets scanned at the entrance appear here.',
  cancelled: 'Cancelled, refunded and revoked tickets appear here.',
};

function isFilter(value: string | null): value is MyTicketFilter {
  return MY_TICKET_FILTERS.includes(value as MyTicketFilter);
}

/** Every ticket the customer holds, by tab. */
export function MyTicketsPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('filter');
  const filter: MyTicketFilter = isFilter(raw) ? raw : 'upcoming';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data, isPending, error, refetch } = useMyTickets(filter, page);

  return (
    <PageContainer>
      <PageHeader
        eyebrow="My account"
        title="My tickets"
        description="Open a ticket to show its QR code at the entrance, download or print it."
      />
      <Tabs value={filter} onValueChange={(next) => setParams({ filter: next })} className="mb-6">
        <TabsList aria-label="Ticket filter">
          {MY_TICKET_FILTERS.map((f) => (
            <TabsTrigger key={f} value={f}>
              {TICKET_FILTER_LABELS[f]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {isPending ? (
        <Skeleton className="h-48" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Ticket}
          title={`No ${TICKET_FILTER_LABELS[filter].toLowerCase()} tickets`}
          description={EMPTY[filter]}
          action={
            filter === 'upcoming' ? (
              <Button asChild variant="outline">
                <Link to="/events">Explore events</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <ul className="grid gap-3">
            {data.items.map((ticket) => (
              <li key={ticket.id}>
                <TicketCard ticket={ticket} />
              </li>
            ))}
          </ul>
          <Pagination
            className="mt-6"
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={(next) => setParams({ filter, page: String(next) })}
          />
        </>
      )}
    </PageContainer>
  );
}
