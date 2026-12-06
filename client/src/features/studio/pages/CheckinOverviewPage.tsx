import { ScanLine, Users } from 'lucide-react';
import { Link } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { can } from '@/features/organizations/api';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';
import { formatEventDateTime } from '@/lib/zoned-time';

import { useCheckinOverview } from '../api';

/** Studio entry points for door work: pick an event to scan or see attendees. */
export function CheckinOverviewPage({ mode }: { mode: 'checkin' | 'attendees' }) {
  const org = useScopedOrganization();
  const { data, isPending, error, refetch } = useCheckinOverview(org.id);
  const canScan = can(org, 'checkin.scan');

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Studio"
        title={mode === 'checkin' ? 'Check-in' : 'Attendees'}
        description={
          mode === 'checkin'
            ? 'Choose an event to open the scanner. Scanning needs an internet connection.'
            : 'Choose an event to see its ticket holders and check-in status.'
        }
      />
      {isPending ? (
        <Skeleton className="h-48" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No current events"
          description="Published events (and those that ended in the last two days) appear here."
        />
      ) : (
        <ul className="grid gap-3">
          {data.map((e) => {
            const base = `/organizer/${org.id}/events/${e.id}`;
            return (
              <li
                key={e.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border p-4"
              >
                <span className="grid gap-0.5">
                  <span className="font-medium">{e.title}</span>
                  <span className="text-sm text-muted">
                    {e.startsAt ? formatEventDateTime(e.startsAt, e.timezone) : 'Date TBA'}
                    {e.status === 'cancelled' && ' · cancelled'}
                  </span>
                  <span className="text-sm tabular-nums">
                    {e.checkedIn} / {e.admissible} checked in
                  </span>
                </span>
                <span className="flex gap-2">
                  {mode === 'checkin' && canScan && e.status === 'published' && (
                    <Button asChild>
                      <Link to={`${base}/check-in`}>
                        <ScanLine aria-hidden /> Open scanner
                      </Link>
                    </Button>
                  )}
                  <Button asChild variant="outline">
                    <Link to={`${base}/attendees`}>
                      <Users aria-hidden /> Attendees
                    </Link>
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </PageContainer>
  );
}

export function CheckinStudioPage() {
  return <CheckinOverviewPage mode="checkin" />;
}

export function AttendeesStudioPage() {
  return <CheckinOverviewPage mode="attendees" />;
}
