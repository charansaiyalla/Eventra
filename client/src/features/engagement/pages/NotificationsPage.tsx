import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

import { engagementApi, engagementKeys, useNotifications } from '../api';

export function NotificationsPage() {
  const [params, setParams] = useSearchParams();
  const unread = params.get('show') === 'unread';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data, isPending, error, refetch } = useNotifications(unread, page);
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: engagementKeys.notificationsAll });
  const markAll = useMutation({ mutationFn: engagementApi.markAllRead, onSuccess: refresh });
  const markOne = useMutation({
    mutationFn: (id: string) => engagementApi.markRead(id),
    onSuccess: refresh,
  });

  return (
    <PageContainer className="max-w-3xl">
      <PageHeader
        eyebrow="My account"
        title="Notifications"
        description="Updates about your bookings, tickets, refunds and reviews."
        actions={
          <Button variant="outline" loading={markAll.isPending} onClick={() => markAll.mutate()}>
            Mark all as read
          </Button>
        }
      />
      <Tabs
        value={unread ? 'unread' : 'all'}
        onValueChange={(v) => setParams(v === 'unread' ? { show: 'unread' } : {})}
        className="mb-6"
      >
        <TabsList aria-label="Filter notifications">
          <TabsTrigger value="all">All</TabsTrigger>
          <TabsTrigger value="unread">Unread</TabsTrigger>
        </TabsList>
      </Tabs>
      {isPending ? (
        <Skeleton className="h-48" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Bell}
          title={unread ? 'No unread notifications' : 'No notifications yet'}
          description="We'll let you know when something happens with your bookings."
        />
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((n) => (
              <li
                key={n.id}
                className={cn(
                  'flex items-start justify-between gap-3 rounded-card border border-border p-4',
                  !n.read && 'border-accent/40',
                )}
              >
                <div className="grid gap-0.5">
                  <p className={cn('text-sm', !n.read && 'font-semibold')}>
                    {n.link ? (
                      <Link
                        to={n.link}
                        className="hover:underline"
                        onClick={() => !n.read && markOne.mutate(n.id)}
                      >
                        {n.title}
                      </Link>
                    ) : (
                      n.title
                    )}
                  </p>
                  <p className="text-sm text-muted">{n.body}</p>
                  <p className="text-xs text-muted">{new Date(n.createdAt).toLocaleString()}</p>
                </div>
                {!n.read && (
                  <Button size="sm" variant="ghost" onClick={() => markOne.mutate(n.id)}>
                    Mark read
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <Pagination
            className="mt-6"
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={(next) =>
              setParams({ ...(unread && { show: 'unread' }), page: String(next) })
            }
          />
        </>
      )}
    </PageContainer>
  );
}
