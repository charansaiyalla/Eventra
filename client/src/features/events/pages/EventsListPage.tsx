import type { EventStatus } from '@eventra/shared';
import { CalendarPlus, CalendarX2, MapPin, MonitorSmartphone } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { can } from '@/features/organizations/api';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';
import { formatEventDateTime } from '@/lib/zoned-time';

import { useEventList } from '../api';
import { EventStatusBadge } from '../components/EventStatusBadge';

const TABS: { value: 'all' | EventStatus; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Drafts' },
  { value: 'published', label: 'Published' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'archived', label: 'Archived' },
];

export function EventsListPage() {
  const org = useScopedOrganization();
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') ?? 'all') as 'all' | EventStatus;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const q = params.get('q') ?? '';
  const { data, isPending, error, refetch, isPlaceholderData } = useEventList(org.id, {
    page,
    ...(status !== 'all' && { status }),
    ...(q && { q }),
  });

  const update = (patch: Record<string, string | null>) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(patch)) {
        if (value === null || value === '') next.delete(key);
        else next.set(key, value);
      }
      return next;
    });

  return (
    <PageContainer>
      <PageHeader
        eyebrow={org.name}
        title="Events"
        description="Drafts are private until you publish them."
        actions={
          can(org, 'event.create') && (
            <Button asChild variant="primary">
              <Link to="new">
                <CalendarPlus aria-hidden /> Create event
              </Link>
            </Button>
          )
        }
      />
      <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Tabs
          value={status}
          onValueChange={(value) => update({ status: value === 'all' ? null : value, page: null })}
        >
          <TabsList>
            {TABS.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Input
          type="search"
          aria-label="Search events"
          placeholder="Search by title"
          defaultValue={q}
          className="md:max-w-xs"
          onKeyDown={(e) => {
            if (e.key === 'Enter') update({ q: e.currentTarget.value.trim(), page: null });
          }}
        />
      </div>

      {isPending ? (
        <div className="grid gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={CalendarX2}
          title={status === 'all' && !q ? 'No events yet' : 'Nothing matches'}
          description={
            status === 'all' && !q
              ? 'Create your first event; it stays a draft until you publish.'
              : 'Try another filter.'
          }
        />
      ) : (
        <>
          <ul className={isPlaceholderData ? 'grid gap-3 opacity-60' : 'grid gap-3'}>
            {data.items.map((event) => (
              <li key={event.id}>
                <Link
                  to={event.id}
                  className="flex items-center gap-4 rounded-card border border-border bg-surface p-3 transition-colors hover:border-border-strong"
                >
                  <div className="h-14 w-24 shrink-0 overflow-hidden rounded-md bg-elevated">
                    {event.coverImageUrl && (
                      <img src={event.coverImageUrl} alt="" className="size-full object-cover" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{event.title}</p>
                    <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted">
                      <span>{formatEventDateTime(event.startsAt, event.timezone)}</span>
                      {event.locationType && (
                        <span className="inline-flex items-center gap-1">
                          {event.locationType === 'online' ? (
                            <MonitorSmartphone className="size-3.5" aria-hidden />
                          ) : (
                            <MapPin className="size-3.5" aria-hidden />
                          )}
                          {event.locationType === 'online' ? 'Online' : (event.city ?? '')}
                        </span>
                      )}
                    </p>
                  </div>
                  <EventStatusBadge status={event.status} />
                </Link>
              </li>
            ))}
          </ul>
          <Pagination
            className="mt-6"
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={(next) => update({ page: String(next) })}
          />
        </>
      )}
    </PageContainer>
  );
}
