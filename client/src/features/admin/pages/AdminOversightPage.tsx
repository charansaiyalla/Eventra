import { formatPaise } from '@eventra/shared';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

import { adminApi, adminKeys, useAdminList, type Paged } from '../api';

const TABS = ['bookings', 'payments', 'refunds', 'tickets', 'checkins', 'exceptions'] as const;
type Tab = (typeof TABS)[number];
const LABEL: Record<Tab, string> = {
  bookings: 'Bookings',
  payments: 'Payments',
  refunds: 'Refunds',
  tickets: 'Tickets',
  checkins: 'Check-ins',
  exceptions: 'Exceptions',
};

type Column<T> = { header: string; cell: (row: T) => React.ReactNode; align?: 'right' };

function PagedTable<T>({
  name,
  fetcher,
  columns,
  page,
  onPage,
  rowKey,
}: {
  name: string;
  fetcher: (p: Record<string, unknown>, s?: AbortSignal) => Promise<Paged<T>>;
  columns: Column<T>[];
  page: number;
  onPage: (p: number) => void;
  rowKey: (row: T) => string;
}) {
  const { data, isPending, error, refetch } = useAdminList<T>(name, fetcher, { page, limit: 25 });
  if (isPending) return <Skeleton className="h-64" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  return (
    <>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead
                  key={c.header}
                  className={c.align === 'right' ? 'text-right' : undefined}
                >
                  {c.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map((row) => (
              <TableRow key={rowKey(row)}>
                {columns.map((c) => (
                  <TableCell
                    key={c.header}
                    className={c.align === 'right' ? 'text-right tabular-nums' : 'text-sm'}
                  >
                    {c.cell(row)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Pagination
        className="mt-6"
        page={data.pagination.page}
        totalPages={data.pagination.totalPages}
        onPageChange={onPage}
      />
    </>
  );
}

function Exceptions() {
  const { data, isPending, error, refetch } = useQuery({
    queryKey: adminKeys.exceptions,
    queryFn: ({ signal }) => adminApi.exceptions(signal),
  });
  if (isPending) return <Skeleton className="h-48" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  const empty =
    data.paymentsNeedingReview.length +
      data.bookingsNeedingReview.length +
      data.failedRefunds.length +
      data.failedOutboxMessages.length ===
    0;
  if (empty)
    return (
      <InlineAlert variant="success" title="No reconciliation exceptions">
        Everything is consistent.
      </InlineAlert>
    );
  return (
    <div className="grid gap-6 text-sm">
      {data.paymentsNeedingReview.length > 0 && (
        <section>
          <h2 className="mb-2 font-medium">Payments needing review</h2>
          <ul className="grid gap-1">
            {data.paymentsNeedingReview.map((p) => (
              <li key={p.id}>
                {p.bookingReference} · {p.organizationName} · {formatPaise(p.amount)} —{' '}
                {p.reviewReason ?? 'needs review'}
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.failedRefunds.length > 0 && (
        <section>
          <h2 className="mb-2 font-medium">Failed refunds</h2>
          <ul className="grid gap-1">
            {data.failedRefunds.map((r) => (
              <li key={r.id}>
                {r.bookingReference} · {formatPaise(r.amount)} — {r.failure ?? 'failed'}
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.failedOutboxMessages.length > 0 && (
        <section>
          <h2 className="mb-2 font-medium">Failed background jobs</h2>
          <ul className="grid gap-1">
            {data.failedOutboxMessages.map((m) => (
              <li key={m.id}>
                <span className="font-mono">{m.type}</span> · {m.attempts} attempts — {m.lastError}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Read-only views across all organizers. Nothing here changes money or tickets. */
export function AdminOversightPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab') as Tab | null;
  const tab: Tab = raw && TABS.includes(raw) ? raw : 'bookings';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const onPage = (p: number) => setParams({ tab, page: String(p) });

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Super Admin"
        title="Oversight"
        description="Read-only platform records and reconciliation exceptions."
      />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v })} className="mb-4">
        <TabsList aria-label="Record type">
          {TABS.map((t) => (
            <TabsTrigger key={t} value={t}>
              {LABEL[t]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {tab === 'bookings' && (
        <PagedTable
          name="o-bookings"
          fetcher={adminApi.bookings}
          page={page}
          onPage={onPage}
          rowKey={(r) => r.id}
          columns={[
            { header: 'Reference', cell: (r) => <span className="font-mono">{r.reference}</span> },
            { header: 'Organizer', cell: (r) => r.organizationName },
            { header: 'Customer', cell: (r) => r.customerEmail },
            { header: 'Status', cell: (r) => <Badge variant="outline">{r.status}</Badge> },
            { header: 'Total', cell: (r) => formatPaise(r.total), align: 'right' },
          ]}
        />
      )}
      {tab === 'payments' && (
        <PagedTable
          name="o-payments"
          fetcher={adminApi.payments}
          page={page}
          onPage={onPage}
          rowKey={(r) => r.id}
          columns={[
            {
              header: 'Booking',
              cell: (r) => <span className="font-mono">{r.bookingReference}</span>,
            },
            { header: 'Organizer', cell: (r) => r.organizationName },
            {
              header: 'Status',
              cell: (r) => <Badge variant={r.needsReview ? 'danger' : 'outline'}>{r.status}</Badge>,
            },
            {
              header: 'Provider ID',
              cell: (r) => <span className="font-mono text-xs">{r.providerPaymentId ?? '—'}</span>,
            },
            { header: 'Amount', cell: (r) => formatPaise(r.amount), align: 'right' },
          ]}
        />
      )}
      {tab === 'refunds' && (
        <PagedTable
          name="o-refunds"
          fetcher={adminApi.refunds}
          page={page}
          onPage={onPage}
          rowKey={(r) => r.id}
          columns={[
            {
              header: 'Booking',
              cell: (r) => <span className="font-mono">{r.bookingReference}</span>,
            },
            { header: 'Organizer', cell: (r) => r.organizationName },
            { header: 'Reason', cell: (r) => r.reason.replace(/_/g, ' ') },
            { header: 'Status', cell: (r) => <Badge variant="outline">{r.status}</Badge> },
            { header: 'Amount', cell: (r) => formatPaise(r.amount), align: 'right' },
          ]}
        />
      )}
      {tab === 'tickets' && (
        <PagedTable
          name="o-tickets"
          fetcher={adminApi.tickets}
          page={page}
          onPage={onPage}
          rowKey={(r) => r.ticketId}
          columns={[
            { header: 'Ticket', cell: (r) => <span className="font-mono">{r.ticketId}</span> },
            { header: 'Event', cell: (r) => r.eventTitle },
            { header: 'Holder', cell: (r) => r.holderEmail },
            { header: 'Status', cell: (r) => <Badge variant="outline">{r.status}</Badge> },
          ]}
        />
      )}
      {tab === 'checkins' && (
        <PagedTable
          name="o-checkins"
          fetcher={adminApi.checkins}
          page={page}
          onPage={onPage}
          rowKey={(r) => r.id}
          columns={[
            { header: 'Time', cell: (r) => new Date(r.createdAt).toLocaleString() },
            { header: 'Event', cell: (r) => r.eventTitle },
            {
              header: 'Ticket',
              cell: (r) => <span className="font-mono">{r.ticketId ?? '—'}</span>,
            },
            { header: 'Result', cell: (r) => r.result.replace('_', ' ') },
            { header: 'Staff', cell: (r) => r.staffName ?? '—' },
          ]}
        />
      )}
      {tab === 'exceptions' && <Exceptions />}
    </PageContainer>
  );
}
