import { formatPaise, type Refund, type RefundStatus } from '@eventra/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, ReceiptText, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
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
import { Textarea } from '@/components/ui/textarea';
import { can } from '@/features/organizations/api';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';
import { getErrorMessage } from '@/lib/api/api-error';

import { refundsApi, useOrganizationRefunds } from './api';
import { REFUND_REASON, REFUND_STATUS } from './labels';

const TABS: { value: RefundStatus | 'all'; label: string }[] = [
  { value: 'requested', label: 'To review' },
  { value: 'processing', label: 'Processing' },
  { value: 'succeeded', label: 'Refunded' },
  { value: 'failed', label: 'Failed' },
  { value: 'all', label: 'All' },
];

export function RefundsPage() {
  const org = useScopedOrganization();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<RefundStatus | 'all'>('requested');
  const [page, setPage] = useState(1);
  const [rejecting, setRejecting] = useState<Refund | null>(null);
  const [reason, setReason] = useState('');
  const status = tab === 'all' ? undefined : tab;
  const { data, isPending, error, refetch, isPlaceholderData } = useOrganizationRefunds(
    org.id,
    status,
    page,
  );
  const manage = can(org, 'refund.manage');
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['organizations', org.id, 'refunds'] });

  const approve = useMutation({
    mutationFn: (refund: Refund) => refundsApi.approve(org.id, refund.id),
    onSuccess: (refund) => {
      toast.success(
        refund.status === 'failed' ? 'Refund failed at the provider' : 'Refund sent for processing',
      );
      void refresh();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const reject = useMutation({
    mutationFn: () => refundsApi.reject(org.id, rejecting!.id, reason.trim()),
    onSuccess: () => {
      toast.success('Refund declined');
      setRejecting(null);
      setReason('');
      void refresh();
    },
  });

  return (
    <PageContainer>
      <PageHeader
        eyebrow={org.name}
        title="Refunds"
        description="Requests follow each event's cancellation policy. Amounts can never exceed what was paid."
      />
      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value as RefundStatus | 'all');
          setPage(1);
        }}
        className="mb-6"
      >
        <TabsList>
          {TABS.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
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
          icon={ReceiptText}
          title="Nothing here"
          description="Refunds in this state will appear here."
        />
      ) : (
        <>
          <Table className={isPlaceholderData ? 'opacity-60' : undefined}>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead className="hidden md:table-cell">Booking</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead className="hidden lg:table-cell">Reason</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-40">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <span className="grid">
                      <span>{r.customer?.name}</span>
                      <span className="text-xs text-muted">{r.eventTitle}</span>
                    </span>
                  </TableCell>
                  <TableCell className="hidden font-mono text-xs md:table-cell">
                    {r.bookingReference}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {formatPaise(r.amount, r.currency)}
                  </TableCell>
                  <TableCell className="hidden text-sm lg:table-cell">
                    {REFUND_REASON[r.reason]}
                    {r.customerNote && (
                      <span className="block text-xs text-muted">“{r.customerNote}”</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={REFUND_STATUS[r.status].variant}>
                      {REFUND_STATUS[r.status].label}
                    </Badge>
                    {r.failure?.description && (
                      <span className="block text-xs text-danger">{r.failure.description}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {manage && r.status === 'requested' && (
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="primary"
                          loading={approve.isPending && approve.variables?.id === r.id}
                          onClick={() => approve.mutate(r)}
                        >
                          <Check aria-hidden /> Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Decline refund for ${r.bookingReference}`}
                          onClick={() => setRejecting(r)}
                        >
                          <X aria-hidden />
                        </Button>
                      </div>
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
            onPageChange={setPage}
          />
        </>
      )}

      <Dialog open={rejecting !== null} onOpenChange={(open) => !open && setRejecting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Decline this refund?</DialogTitle>
            <DialogDescription>
              The customer keeps their tickets and sees your reason.
            </DialogDescription>
          </DialogHeader>
          {reject.error && (
            <InlineAlert variant="danger">{getErrorMessage(reject.error)}</InlineAlert>
          )}
          <FormField label="Reason" required>
            <Textarea
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRejecting(null)}>
              Back
            </Button>
            <Button
              variant="destructive"
              disabled={reason.trim().length < 5}
              loading={reject.isPending}
              onClick={() => reject.mutate()}
            >
              Decline refund
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
