import { formatPaise } from '@eventra/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';

import { DailyBarChart } from '@/components/charts/daily-bar-chart';
import { PageContainer, PageHeader } from '@/components/common/page';
import { StatTile } from '@/components/data/stat-tile';
import { ErrorState } from '@/components/feedback/states';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

import { adminApi, adminKeys } from '../api';

/** Platform-wide metrics and the queues that need a super admin. */
export function AdminDashboardPage() {
  const { data, isPending, error, refetch } = useQuery({
    queryKey: adminKeys.dashboard,
    queryFn: ({ signal }) => adminApi.dashboard(signal),
  });
  const count = (v: number) => v.toLocaleString('en-IN');

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Super Admin"
        title="Platform overview"
        description="Live figures from Eventra's database. Revenue is money captured by Razorpay across all organizers."
      />
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <div className="grid gap-8">
          <section aria-labelledby="queues" className="grid gap-3">
            <h2 id="queues" className="text-h3">
              Needs attention
            </h2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
              {[
                [
                  'Verifications',
                  data.queues.pendingVerifications,
                  '/admin/organizations?verification=pending',
                ],
                [
                  'Event reviews',
                  data.queues.pendingEventReviews,
                  '/admin/moderation?reviewStatus=pending',
                ],
                ['Event reports', data.queues.openEventReports, '/admin/moderation?reported=true'],
                ['Pending reviews', data.queues.pendingReviewModeration, '/admin/reviews'],
                [
                  'Payment exceptions',
                  data.queues.paymentExceptions,
                  '/admin/oversight?tab=exceptions',
                ],
                [
                  'Failed jobs',
                  data.queues.failedOutboxMessages,
                  '/admin/oversight?tab=exceptions',
                ],
              ].map(([label, value, to]) => (
                <Link
                  key={label as string}
                  to={to as string}
                  className="rounded-card focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <StatTile
                    label={label as string}
                    value={value as number}
                    className={(value as number) > 0 ? 'border-warning/50' : undefined}
                  />
                </Link>
              ))}
            </div>
          </section>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile
              label="Users"
              value={count(data.users.total)}
              hint={`${data.users.newLast30Days} new in 30 days`}
            />
            <StatTile
              label="Organizations"
              value={count(data.organizations.total)}
              hint={`${data.organizations.suspended} suspended`}
            />
            <StatTile
              label="Live events"
              value={count(data.events.published)}
              hint={`${data.events.draft} drafts`}
            />
            <StatTile
              label="Captured (30 days)"
              value={formatPaise(data.commerce.capturedLast30Days)}
              hint={`${formatPaise(data.commerce.refundedLast30Days)} refunded · ${data.commerce.ticketsSoldLast30Days} tickets`}
            />
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardContent>
                <DailyBarChart
                  title="Captured per day"
                  data={data.dailyCaptured}
                  format={(v) => formatPaise(v)}
                />
              </CardContent>
            </Card>
            <Card>
              <CardContent>
                <DailyBarChart title="Sign-ups per day" data={data.dailySignups} format={count} />
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </PageContainer>
  );
}
