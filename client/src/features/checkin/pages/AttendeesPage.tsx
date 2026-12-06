import { ATTENDEE_FILTERS, type AttendeeFilter, type AttendeeRow } from '@eventra/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ScanLine, Search, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { StatTile } from '@/components/data/stat-tile';
import { EmptyState, ErrorState, PageLoader } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import { Textarea } from '@/components/ui/textarea';
import { useOrganizerEvent } from '@/features/events/api';
import { TICKET_STATUS } from '@/features/my-tickets/labels';
import { can } from '@/features/organizations/api';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';
import { getErrorMessage } from '@/lib/api/api-error';

import { checkinApi, checkinKeys, useAttendee, useAttendees, useCheckinStats } from '../api';
import { ATTENDEE_FILTER_LABEL, METHOD_LABEL, RESULT_LABEL } from '../labels';

const ALL_TYPES = 'all';

function isFilter(value: string | null): value is AttendeeFilter {
  return ATTENDEE_FILTERS.includes(value as AttendeeFilter);
}

function AttendeeDialog({
  orgId,
  eventId,
  ticketId,
  onClose,
}: {
  orgId: string;
  eventId: string;
  ticketId: string;
  onClose: () => void;
}) {
  const org = useScopedOrganization();
  const queryClient = useQueryClient();
  const { data, isPending, error } = useAttendee(orgId, eventId, ticketId);
  const [reason, setReason] = useState('');
  const [reversing, setReversing] = useState(false);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: checkinKeys.all(orgId, eventId) });

  const checkIn = useMutation({
    mutationFn: () => checkinApi.manualCheckIn(orgId, eventId, ticketId),
    onSuccess: (result) => {
      if (result.accepted) toast.success(`${result.attendee?.holderName ?? 'Attendee'} checked in`);
      else toast.error(result.message);
      void refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const reverse = useMutation({
    mutationFn: () => checkinApi.reverse(orgId, eventId, ticketId, reason.trim()),
    onSuccess: () => {
      toast.success('Check-in reversed');
      setReversing(false);
      setReason('');
      void refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const canScan = can(org, 'checkin.scan');

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{data?.holderName ?? 'Attendee'}</DialogTitle>
          <DialogDescription className="font-mono">{ticketId}</DialogDescription>
        </DialogHeader>
        {isPending ? (
          <Skeleton className="h-40" />
        ) : error ? (
          <ErrorState error={error} />
        ) : (
          <div className="grid gap-4 text-sm">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5">
              <dt className="text-muted">Status</dt>
              <dd>
                <Badge variant={TICKET_STATUS[data.status].variant}>
                  {TICKET_STATUS[data.status].label}
                </Badge>
              </dd>
              <dt className="text-muted">Email</dt>
              <dd className="break-all">{data.holderEmail}</dd>
              <dt className="text-muted">Ticket</dt>
              <dd>{data.ticketName}</dd>
              <dt className="text-muted">Booking</dt>
              <dd>{data.bookingReference}</dd>
              {data.checkedInAt && (
                <>
                  <dt className="text-muted">Checked in</dt>
                  <dd>
                    {new Date(data.checkedInAt).toLocaleString()}
                    {data.checkedInByName && ` by ${data.checkedInByName}`}
                  </dd>
                </>
              )}
              {data.revocationReason && (
                <>
                  <dt className="text-muted">Revoked</dt>
                  <dd>{data.revocationReason}</dd>
                </>
              )}
            </dl>
            <div>
              <h3 className="mb-1.5 font-medium">History</h3>
              {data.history.length === 0 ? (
                <p className="text-muted">No scans yet.</p>
              ) : (
                <ul className="grid gap-1">
                  {data.history.map((h) => (
                    <li key={h.id} className="flex justify-between gap-3">
                      <span>
                        {h.method === 'reversal' ? 'Reversed' : RESULT_LABEL[h.result].title}
                        {h.reason && <span className="text-muted"> · {h.reason}</span>}
                      </span>
                      <span className="shrink-0 text-xs text-muted">
                        {METHOD_LABEL[h.method]} · {h.staffName ?? 'staff'} ·{' '}
                        {new Date(h.createdAt).toLocaleString()}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {reversing && (
              <FormField label="Reason for reversal" required>
                <Textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={300}
                  rows={2}
                />
              </FormField>
            )}
          </div>
        )}
        {data && canScan && (
          <DialogFooter>
            {data.status === 'valid' && (
              <Button loading={checkIn.isPending} onClick={() => checkIn.mutate()}>
                Check in manually
              </Button>
            )}
            {data.status === 'used' &&
              (reversing ? (
                <>
                  <Button variant="ghost" onClick={() => setReversing(false)}>
                    Keep check-in
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={reason.trim().length < 3}
                    loading={reverse.isPending}
                    onClick={() => reverse.mutate()}
                  >
                    Reverse check-in
                  </Button>
                </>
              ) : (
                <Button variant="outline" onClick={() => setReversing(true)}>
                  Reverse check-in…
                </Button>
              ))}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Everyone holding a ticket for the event: search, filter, detail, manual actions. */
export function AttendeesPage() {
  const org = useScopedOrganization();
  const { eventId = '' } = useParams();
  const event = useOrganizerEvent(org.id, eventId);
  const stats = useCheckinStats(org.id, eventId);
  const [params, setParams] = useSearchParams();
  const rawFilter = params.get('filter');
  const query = {
    q: params.get('q') ?? '',
    filter: isFilter(rawFilter) ? rawFilter : 'all',
    ticketTypeId: params.get('type') ?? '',
    page: Math.max(1, Number(params.get('page')) || 1),
  } as const;
  const [search, setSearch] = useState(query.q);
  const [selected, setSelected] = useState<string | null>(null);
  const list = useAttendees(org.id, eventId, query);

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next);
  };

  if (event.isPending) return <PageLoader label="Loading event" />;
  if (event.error) {
    return (
      <PageContainer>
        <ErrorState error={event.error} title="Event not found" />
      </PageContainer>
    );
  }
  const s = stats.data;

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Attendees"
        title={event.data.title}
        description="Ticket holders for this event, their check-in status and history."
        actions={
          can(org, 'checkin.scan') && event.data.status === 'published' ? (
            <Button asChild>
              <Link to="../check-in" relative="path">
                <ScanLine aria-hidden /> Open scanner
              </Link>
            </Button>
          ) : undefined
        }
      />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Checked in" value={s ? `${s.checkedIn} / ${s.admissible}` : '—'} />
        <StatTile label="Still to arrive" value={s?.remaining ?? '—'} />
        <StatTile label="Void tickets" value={s?.voided ?? '—'} />
        <StatTile label="Rejected scans" value={s?.rejectedScans ?? '—'} />
      </div>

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
              placeholder="Name, email, ticket ID or booking"
            />
          </FormField>
          <Button type="submit" variant="secondary" size="icon" aria-label="Search attendees">
            <Search aria-hidden />
          </Button>
        </form>
        <Select
          value={query.filter}
          onValueChange={(v) => update({ filter: v === 'all' ? '' : v })}
        >
          <SelectTrigger aria-label="Check-in status" className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ATTENDEE_FILTERS.map((f) => (
              <SelectItem key={f} value={f}>
                {ATTENDEE_FILTER_LABEL[f]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={query.ticketTypeId || ALL_TYPES}
          onValueChange={(v) => update({ type: v === ALL_TYPES ? '' : v })}
        >
          <SelectTrigger aria-label="Ticket type" className="w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_TYPES}>All ticket types</SelectItem>
            {(s?.byTicketType ?? []).map((t) => (
              <SelectItem key={t.ticketTypeId} value={t.ticketTypeId}>
                {t.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {list.isPending ? (
        <Skeleton className="h-64" />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No attendees found"
          description={
            query.q || query.filter !== 'all' || query.ticketTypeId
              ? 'Try a different search or filter.'
              : 'Tickets appear here once bookings are confirmed.'
          }
        />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Attendee</TableHead>
                <TableHead>Ticket</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Checked in</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.data.items.map((row: AttendeeRow) => (
                <TableRow key={row.ticketId}>
                  <TableCell>
                    <button
                      type="button"
                      className="text-left font-medium hover:underline"
                      onClick={() => setSelected(row.ticketId)}
                    >
                      {row.holderName}
                    </button>
                    <span className="block text-xs text-muted">{row.holderEmail}</span>
                  </TableCell>
                  <TableCell>
                    {row.ticketName}
                    <span className="block font-mono text-xs text-muted">{row.ticketId}</span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={TICKET_STATUS[row.status].variant}>
                      {TICKET_STATUS[row.status].label}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted">
                    {row.checkedInAt ? new Date(row.checkedInAt).toLocaleTimeString() : '—'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pagination
            className="mt-6"
            page={list.data.pagination.page}
            totalPages={list.data.pagination.totalPages}
            onPageChange={(next) => update({ page: String(next) })}
          />
        </>
      )}
      {selected && (
        <AttendeeDialog
          orgId={org.id}
          eventId={eventId}
          ticketId={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </PageContainer>
  );
}
