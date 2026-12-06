import { formatPaise } from '@eventra/shared';
import { CalendarDays, IndianRupee, ReceiptText, Ticket } from 'lucide-react';
import { Link } from 'react-router';

import { DailyBarChart } from '@/components/charts/daily-bar-chart';
import { PageContainer, PageHeader } from '@/components/common/page';
import { StatTile } from '@/components/data/stat-tile';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { BOOKING_STATUS } from '@/features/checkout/labels';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';
import { formatEventDateTime } from '@/lib/zoned-time';

import { useStudioDashboard } from '../api';

/** Organizer Studio home: real event, sales and revenue numbers (by permission). */
export function StudioDashboardPage() {
  const org = useScopedOrganization();
  const { data, isPending, error, refetch } = useStudioDashboard(org.id);
  const base = `/organizer/${org.id}`;

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Studio"
        title="Dashboard"
        description={`How ${org.name} is doing. Figures come from confirmed bookings and Razorpay payments.`}
      />
      {isPending ? (
        <div className="grid gap-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-64" />
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <div className="grid gap-8">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile
              icon={CalendarDays}
              label="Live events"
              value={data.events.counts.published}
              hint={`${data.events.counts.draft} draft`}
            />
            {data.sales && (
              <>
                <StatTile
                  icon={Ticket}
                  label="Tickets sold (30 days)"
                  value={data.sales.ticketsSoldLast30Days}
                  hint={`${data.sales.ticketsSoldAllTime} valid overall`}
                />
                <StatTile
                  icon={ReceiptText}
                  label="Refund requests"
                  value={data.sales.pendingRefundRequests}
                  hint="Awaiting a decision"
                />
              </>
            )}
            {data.revenue && (
              <StatTile
                icon={IndianRupee}
                label="Net (30 days)"
                value={formatPaise(data.revenue.netLast30Days, data.revenue.currency)}
                hint={`${formatPaise(data.revenue.capturedLast30Days)} captured − ${formatPaise(data.revenue.refundedLast30Days)} refunded`}
              />
            )}
          </div>

          {data.revenue && (
            <Card>
              <CardContent>
                <DailyBarChart
                  title="Captured per day (last 30 days)"
                  data={data.revenue.dailyCaptured}
                  format={(v) => formatPaise(v, data.revenue!.currency)}
                />
              </CardContent>
            </Card>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <section className="grid content-start gap-3" aria-labelledby="upcoming-heading">
              <div className="flex items-end justify-between">
                <h2 id="upcoming-heading" className="text-h3">
                  Upcoming events
                </h2>
                <Link to={`${base}/events`} className="text-sm text-accent hover:underline">
                  All events
                </Link>
              </div>
              {data.events.upcoming.length === 0 ? (
                <EmptyState
                  icon={CalendarDays}
                  title="No upcoming live events"
                  description="Publish an event to start selling."
                />
              ) : (
                <ul className="grid gap-2">
                  {data.events.upcoming.map((e) => (
                    <li key={e.id}>
                      <Link
                        to={`${base}/events/${e.id}`}
                        className="grid gap-1 rounded-card border border-border p-3 hover:border-border-strong"
                      >
                        <span className="font-medium">{e.title}</span>
                        <span className="text-xs text-muted">
                          {e.startsAt ? formatEventDateTime(e.startsAt, e.timezone) : 'Date TBA'}
                        </span>
                        <span className="text-xs text-muted tabular-nums">
                          {e.sold} / {e.capacity} sold · {e.checkedIn} checked in
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {data.sales && (
              <section className="grid content-start gap-3" aria-labelledby="recent-heading">
                <div className="flex items-end justify-between">
                  <h2 id="recent-heading" className="text-h3">
                    Recent bookings
                  </h2>
                  <Link to={`${base}/bookings`} className="text-sm text-accent hover:underline">
                    All bookings
                  </Link>
                </div>
                {data.sales.recentBookings.length === 0 ? (
                  <EmptyState
                    icon={Ticket}
                    title="No bookings yet"
                    description="Bookings appear here as customers check out."
                  />
                ) : (
                  <ul className="grid gap-2">
                    {data.sales.recentBookings.map((b) => (
                      <li key={b.id}>
                        <Link
                          to={`${base}/bookings/${b.id}`}
                          className="flex items-center justify-between gap-3 rounded-card border border-border p-3 hover:border-border-strong"
                        >
                          <span className="grid gap-0.5">
                            <span className="text-sm font-medium">{b.customer.name}</span>
                            <span className="text-xs text-muted">
                              {b.event.title} · {b.reference}
                            </span>
                          </span>
                          <span className="grid justify-items-end gap-1">
                            <span className="text-sm tabular-nums">
                              {formatPaise(b.total, b.currency)}
                            </span>
                            <Badge variant={BOOKING_STATUS[b.status].variant}>
                              {BOOKING_STATUS[b.status].label}
                            </Badge>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        </div>
      )}
    </PageContainer>
  );
}
