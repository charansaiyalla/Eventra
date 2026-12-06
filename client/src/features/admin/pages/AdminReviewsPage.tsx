import type { ModerationReview, ReviewStatus } from '@eventra/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { getErrorMessage } from '@/lib/api/api-error';

import { adminApi, adminKeys, useAdminList } from '../api';
import { ReasonDialog } from '../components';

type Decision = 'published' | 'hidden' | 'rejected';

/** Review moderation queue (pending first, reported next). */
export function AdminReviewsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'pending';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const query = {
    page,
    limit: 25,
    ...(tab === 'reported' ? { reported: 'true' } : { status: tab as ReviewStatus }),
  };
  const { data, isPending, error, refetch } = useAdminList<ModerationReview>(
    'reviews',
    adminApi.reviews,
    query,
  );
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<{ id: string; decision: Decision } | null>(null);
  const act = useMutation({
    mutationFn: (note: string) =>
      adminApi.moderateReview(pending!.id, pending!.decision, note || null),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.all });
      toast.success('Review moderated');
      setPending(null);
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Super Admin"
        title="Reviews"
        description="Publish, hide or reject attendee reviews."
      />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v })} className="mb-4">
        <TabsList aria-label="Review queue">
          <TabsTrigger value="pending">Pending</TabsTrigger>
          <TabsTrigger value="reported">Reported</TabsTrigger>
          <TabsTrigger value="published">Published</TabsTrigger>
          <TabsTrigger value="hidden">Hidden</TabsTrigger>
        </TabsList>
      </Tabs>
      {isPending ? (
        <Skeleton className="h-48" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState
          title="Nothing to moderate"
          description="New reviews and reports appear here."
        />
      ) : (
        <>
          <ul className="grid gap-3">
            {data.items.map((r) => (
              <li key={r.id} className="grid gap-2 rounded-card border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm">
                    <span className="font-medium">{r.eventTitle}</span> · {r.rating}/5 ·{' '}
                    {r.authorName} ({r.authorEmail})
                  </span>
                  <span className="flex items-center gap-2">
                    <Badge variant="outline">{r.status}</Badge>
                    {r.reportCount > 0 && (
                      <Badge variant="danger">
                        {r.reportCount} report(s): {r.reportReasons.join(', ')}
                      </Badge>
                    )}
                  </span>
                </div>
                {r.title && <p className="font-medium">{r.title}</p>}
                <p className="text-sm whitespace-pre-line">{r.body}</p>
                <div className="flex flex-wrap gap-2">
                  {(r.status === 'pending' || r.status === 'hidden') && (
                    <Button
                      size="sm"
                      onClick={() => setPending({ id: r.id, decision: 'published' })}
                    >
                      Publish
                    </Button>
                  )}
                  {r.status === 'published' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setPending({ id: r.id, decision: 'hidden' })}
                    >
                      Hide
                    </Button>
                  )}
                  {r.status !== 'rejected' && (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => setPending({ id: r.id, decision: 'rejected' })}
                    >
                      Reject
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <Pagination
            className="mt-6"
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={(p) => setParams({ tab, page: String(p) })}
          />
        </>
      )}
      {pending && (
        <ReasonDialog
          title={
            { published: 'Publish review?', hidden: 'Hide review?', rejected: 'Reject review?' }[
              pending.decision
            ]
          }
          description="The author is notified when a review is published or rejected."
          optional
          destructive={pending.decision === 'rejected'}
          confirmLabel="Confirm"
          loading={act.isPending}
          onConfirm={(note) => act.mutate(note)}
          onClose={() => setPending(null)}
        />
      )}
    </PageContainer>
  );
}
