import { formatPaise } from '@eventra/shared';

import { StatTile } from '@/components/data/stat-tile';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

import { useEventSummary } from './api';

/** Event operations at a glance: sales per ticket type, bookings, check-in, revenue. */
export function EventOperationsPanel({ orgId, eventId }: { orgId: string; eventId: string }) {
  const { data, isPending, error } = useEventSummary(orgId, eventId);
  if (error) return null;
  if (isPending) return <Skeleton className="h-32" />;
  const sold = data.ticketTypes.reduce((s, t) => s + t.sold, 0);
  const capacity = data.ticketTypes.reduce((s, t) => s + t.capacity, 0);

  return (
    <Card>
      <CardContent className="grid gap-4">
        <h2 className="font-heading text-lg font-semibold">Operations</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatTile label="Sold" value={`${sold} / ${capacity}`} />
          <StatTile label="Confirmed bookings" value={data.bookings.confirmed} />
          <StatTile label="Checked in" value={`${data.checkedIn} / ${data.ticketsIssued}`} />
          {data.revenue ? (
            <StatTile
              label="Net revenue"
              value={formatPaise(data.revenue.net, data.revenue.currency)}
              hint={`${formatPaise(data.revenue.refunded)} refunded`}
            />
          ) : (
            <StatTile label="Pending payment" value={data.bookings.pending} />
          )}
        </div>
        {data.ticketTypes.length > 0 && (
          <ul className="grid gap-2 text-sm">
            {data.ticketTypes.map((t) => {
              const pct = t.capacity > 0 ? Math.round((t.sold / t.capacity) * 100) : 0;
              return (
                <li key={t.id} className="grid gap-1">
                  <span className="flex justify-between">
                    <span>{t.name}</span>
                    <span className="text-muted tabular-nums">
                      {t.sold} sold · {t.reserved} held · {t.available} left
                    </span>
                  </span>
                  <span
                    className="h-1.5 overflow-hidden rounded-full bg-border"
                    role="progressbar"
                    aria-label={`${t.name} sold`}
                    aria-valuenow={pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <span
                      className="block h-full rounded-full bg-accent"
                      style={{ width: `${pct}%` }}
                    />
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
