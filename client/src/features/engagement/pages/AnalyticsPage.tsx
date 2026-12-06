import { useState } from 'react';
import { useSearchParams } from 'react-router';

import { DailyBarChart } from '@/components/charts/daily-bar-chart';
import { PageContainer, PageHeader } from '@/components/common/page';
import { StatTile } from '@/components/data/stat-tile';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { SalesInsightsPanel } from '@/features/ai/SalesInsightsPanel';
import { can } from '@/features/organizations/api';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';

import { useAnalytics } from '../api';

const DAY_RX = /^\d{4}-\d{2}-\d{2}$/;
const pct = (rate: number | null) => (rate === null ? '—' : `${(rate * 100).toFixed(1)}%`);
const count = (v: number) => v.toLocaleString('en-IN');

/** Traffic, funnel and conversion for the organization's events. */
export function AnalyticsPage() {
  const org = useScopedOrganization();
  const [params, setParams] = useSearchParams();
  const pick = (k: string) => (DAY_RX.test(params.get(k) ?? '') ? params.get(k)! : '');
  const from = pick('from');
  const to = pick('to');
  const [draft, setDraft] = useState({ from, to });
  const allowed = can(org, 'analytics.read');
  const { data, isPending, error, refetch } = useAnalytics(org.id, from, to);

  if (!allowed) {
    return (
      <PageContainer>
        <InlineAlert variant="danger" title="Access denied">
          Analytics needs the analytics.read permission.
        </InlineAlert>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Studio"
        title="Analytics"
        description="Event page traffic and how it turns into bookings. Visitors who send Do-Not-Track or Global Privacy Control are not counted."
      />
      <form
        className="mb-6 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const next = new URLSearchParams();
          if (draft.from) next.set('from', draft.from);
          if (draft.to) next.set('to', draft.to);
          setParams(next);
        }}
      >
        <FormField label="From">
          <Input
            type="date"
            value={draft.from}
            onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
          />
        </FormField>
        <FormField label="To">
          <Input
            type="date"
            value={draft.to}
            onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
          />
        </FormField>
        <Button type="submit" variant="secondary">
          Apply
        </Button>
        {!from && !to && <span className="text-sm text-muted">Last 30 days</span>}
      </form>
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <div className="grid gap-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <StatTile label="Page views" value={count(data.totals.views)} />
            <StatTile
              label="Unique visitors"
              value={count(data.totals.uniqueVisitors)}
              hint="Per day, per event"
            />
            <StatTile
              label="Checkouts started"
              value={data.includesSales ? count(data.totals.reservations) : '—'}
            />
            <StatTile
              label="Bookings"
              value={data.includesSales ? count(data.totals.confirmedBookings) : '—'}
            />
            <StatTile
              label="Conversion"
              value={pct(data.totals.conversionRate)}
              hint="Bookings ÷ unique visitors"
            />
          </div>
          <SalesInsightsPanel orgId={org.id} range={{ from, to }} />
          {!data.includesSales && (
            <InlineAlert variant="info" title="Sales figures hidden">
              Booking numbers need the booking.read permission.
            </InlineAlert>
          )}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardContent>
                <DailyBarChart
                  title="Unique visitors per day"
                  data={data.dailyUniqueVisitors}
                  format={count}
                />
              </CardContent>
            </Card>
            {data.includesSales && (
              <Card>
                <CardContent>
                  <DailyBarChart
                    title="Tickets sold per day"
                    data={data.dailyTicketsSold}
                    format={count}
                  />
                </CardContent>
              </Card>
            )}
          </div>
          {data.topEvents.length > 0 && (
            <Card>
              <CardContent className="grid gap-2">
                <h2 className="font-heading text-lg font-semibold">Events</h2>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Event</TableHead>
                      <TableHead className="text-right">Views</TableHead>
                      <TableHead className="text-right">Visitors</TableHead>
                      <TableHead className="text-right">Bookings</TableHead>
                      <TableHead className="text-right">Conversion</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.topEvents.map((e) => (
                      <TableRow key={e.eventId}>
                        <TableCell>{e.title}</TableCell>
                        <TableCell className="text-right tabular-nums">{count(e.views)}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {count(e.uniqueVisitors)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {data.includesSales ? count(e.confirmedBookings) : '—'}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {pct(e.conversionRate)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </PageContainer>
  );
}
