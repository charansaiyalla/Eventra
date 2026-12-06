import type { AdminEventRow, EventModerationAction } from '@eventra/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { ErrorState } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import { getErrorMessage } from '@/lib/api/api-error';

import { adminApi, adminKeys, useAdminList } from '../api';
import { ReasonDialog, SearchBar } from '../components';

const ACTION_LABEL: Record<EventModerationAction, string> = {
  approve: 'Approve',
  reject: 'Reject',
  request_changes: 'Request changes',
  unpublish: 'Unpublish',
  suspend: 'Suspend',
  restore: 'Restore',
};

function EventDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data, isPending, error } = useQuery({
    queryKey: adminKeys.detail('event', id),
    queryFn: ({ signal }) => adminApi.event(id, signal),
  });
  const [pending, setPending] = useState<EventModerationAction | null>(null);
  const act = useMutation({
    mutationFn: (note: string) => adminApi.moderateEvent(id, pending!, note || null),
    onSuccess: (updated) => {
      queryClient.setQueryData(adminKeys.detail('event', id), updated);
      void queryClient.invalidateQueries({ queryKey: adminKeys.all });
      toast.success('Moderation applied');
      setPending(null);
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const actions: EventModerationAction[] = !data
    ? []
    : [
        ...(['pending', 'not_required', 'changes_requested'].includes(data.reviewStatus) &&
        data.status === 'draft'
          ? (['approve', 'request_changes', 'reject'] as const)
          : []),
        ...(data.status === 'published' && data.ticketsSold === 0 ? (['unpublish'] as const) : []),
        ...(data.suspended ? (['restore'] as const) : (['suspend'] as const)),
      ];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{data?.title ?? 'Event'}</DialogTitle>
        </DialogHeader>
        {isPending ? (
          <Skeleton className="h-48" />
        ) : error ? (
          <ErrorState error={error} />
        ) : (
          <div className="grid gap-4 text-sm">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5">
              <dt className="text-muted">Organizer</dt>
              <dd>{data.organization.name}</dd>
              <dt className="text-muted">Status</dt>
              <dd>
                {data.status}
                {data.suspended && (
                  <Badge variant="danger" className="ml-2">
                    suspended
                  </Badge>
                )}
              </dd>
              <dt className="text-muted">Review</dt>
              <dd>
                {data.reviewStatus.replace('_', ' ')}
                {data.reviewNote && <span className="text-muted"> · {data.reviewNote}</span>}
              </dd>
              <dt className="text-muted">Tickets sold</dt>
              <dd>{data.ticketsSold}</dd>
              {data.suspensionReason && (
                <>
                  <dt className="text-muted">Suspension reason</dt>
                  <dd>{data.suspensionReason}</dd>
                </>
              )}
            </dl>
            <div>
              <h3 className="mb-1 font-medium">Reports ({data.reports.length})</h3>
              {data.reports.length === 0 ? (
                <p className="text-muted">No reports.</p>
              ) : (
                <ul className="grid max-h-32 gap-1 overflow-auto">
                  {data.reports.map((r) => (
                    <li key={r.id}>
                      <span className="font-medium">{r.reason}</span>
                      {r.details && ` · ${r.details}`}{' '}
                      <span className="text-xs text-muted">({r.reporterEmail})</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h3 className="mb-1 font-medium">History</h3>
              <ul className="grid max-h-32 gap-1 overflow-auto text-xs">
                {data.history.map((h) => (
                  <li key={h.id} className="flex justify-between gap-2">
                    <span className="font-mono">{h.action}</span>
                    <span className="text-muted">
                      {h.actor?.email ?? 'system'} · {new Date(h.createdAt).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {actions.length > 0 && (
          <DialogFooter>
            {actions.map((a) => (
              <Button
                key={a}
                variant={
                  a === 'suspend' || a === 'reject'
                    ? 'destructive'
                    : a === 'approve' || a === 'restore'
                      ? 'primary'
                      : 'outline'
                }
                onClick={() => setPending(a)}
              >
                {ACTION_LABEL[a]}
              </Button>
            ))}
          </DialogFooter>
        )}
        {pending && (
          <ReasonDialog
            title={`${ACTION_LABEL[pending]} this event?`}
            description={
              pending === 'suspend'
                ? 'The event disappears from every public page and sales stop. Existing tickets are not cancelled.'
                : 'Recorded in the event history and the audit log.'
            }
            optional={pending === 'approve' || pending === 'restore'}
            destructive={pending === 'suspend' || pending === 'reject'}
            confirmLabel={ACTION_LABEL[pending]}
            loading={act.isPending}
            onConfirm={(note) => act.mutate(note)}
            onClose={() => setPending(null)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AdminModerationPage() {
  const [params, setParams] = useSearchParams();
  const view =
    params.get('reviewStatus') === 'pending'
      ? 'review'
      : params.get('reported') === 'true'
        ? 'reported'
        : params.get('suspended') === 'true'
          ? 'suspended'
          : 'all';
  const q = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const query = {
    q,
    page,
    limit: 25,
    ...(view === 'review' && { reviewStatus: 'pending' }),
    ...(view === 'reported' && { reported: 'true' }),
    ...(view === 'suspended' && { suspended: 'true' }),
  };
  const { data, isPending, error, refetch } = useAdminList<AdminEventRow>(
    'events',
    adminApi.events,
    query,
  );
  const [selected, setSelected] = useState<string | null>(null);
  const setView = (v: string) =>
    setParams(
      v === 'review'
        ? { reviewStatus: 'pending' }
        : v === 'reported'
          ? { reported: 'true' }
          : v === 'suspended'
            ? { suspended: 'true' }
            : {},
    );

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Super Admin"
        title="Event moderation"
        description="Review events (when pre-publish review is on), handle reports, suspend or restore visibility."
      />
      <Tabs value={view} onValueChange={setView} className="mb-4">
        <TabsList aria-label="Moderation queue">
          <TabsTrigger value="all">All</TabsTrigger>
          <TabsTrigger value="review">Awaiting review</TabsTrigger>
          <TabsTrigger value="reported">Reported</TabsTrigger>
          <TabsTrigger value="suspended">Suspended</TabsTrigger>
        </TabsList>
      </Tabs>
      <SearchBar
        value={q}
        placeholder="Event title"
        onSearch={(v) => setParams({ ...Object.fromEntries(params), q: v })}
      />
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Review</TableHead>
                <TableHead className="text-right">Reports</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((e) => (
                <TableRow key={e.id}>
                  <TableCell>
                    <button
                      type="button"
                      className="text-left font-medium hover:underline"
                      onClick={() => setSelected(e.id)}
                    >
                      {e.title}
                    </button>
                    <span className="block text-xs text-muted">{e.organization.name}</span>
                  </TableCell>
                  <TableCell className="text-sm">
                    {e.status}
                    {e.suspended && (
                      <Badge variant="danger" className="ml-2">
                        suspended
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">{e.reviewStatus.replace('_', ' ')}</TableCell>
                  <TableCell className="text-right tabular-nums">{e.reportCount}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pagination
            className="mt-6"
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={(p) => setParams({ ...Object.fromEntries(params), page: String(p) })}
          />
        </>
      )}
      {selected && <EventDialog id={selected} onClose={() => setSelected(null)} />}
    </PageContainer>
  );
}
