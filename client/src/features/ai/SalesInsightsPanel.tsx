import { formatPaise, type SalesInsights } from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import { RefreshCw, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { InlineAlert } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { getErrorMessage } from '@/lib/api/api-error';

import { aiApi } from './api';

const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1)}%`);

/** AI interpretation of real metrics. The numbers come from Eventra; the text is AI-written. */
export function SalesInsightsPanel({
  orgId,
  range,
}: {
  orgId: string;
  range: { from: string; to: string };
}) {
  const [result, setResult] = useState<SalesInsights | null>(null);
  const run = useMutation({
    mutationFn: (refresh: boolean) => aiApi.insights(orgId, range, refresh),
    onSuccess: setResult,
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const m = result?.metrics;

  return (
    <Card>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-heading text-lg font-semibold">
            <Sparkles className="size-4 text-accent" aria-hidden /> AI sales insights
          </h2>
          <div className="flex gap-2">
            {result && (
              <Button
                size="sm"
                variant="ghost"
                loading={run.isPending && run.variables}
                onClick={() => run.mutate(true)}
              >
                <RefreshCw aria-hidden /> Refresh
              </Button>
            )}
            {!result && (
              <Button size="sm" loading={run.isPending} onClick={() => run.mutate(false)}>
                Generate insights
              </Button>
            )}
          </div>
        </div>
        {!result && (
          <p className="text-sm text-muted">
            Summarises the selected period&apos;s actual traffic, sales, refunds, coupons and
            check-ins, then suggests improvements. Only aggregate numbers are shared with the AI —
            no customer details.
          </p>
        )}
        {result && m && (
          <>
            <div>
              <p className="mb-1 text-xs font-medium tracking-wide text-muted uppercase">
                Actual metrics · {new Date(m.range.from).toLocaleDateString()} –{' '}
                {new Date(m.range.to).toLocaleDateString()}
              </p>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                <dt className="text-muted">Unique visitors</dt>
                <dd className="tabular-nums">{m.uniqueVisitors}</dd>
                <dt className="text-muted">Bookings</dt>
                <dd className="tabular-nums">{m.confirmedBookings}</dd>
                <dt className="text-muted">Tickets sold</dt>
                <dd className="tabular-nums">{m.ticketsSold}</dd>
                <dt className="text-muted">Conversion</dt>
                <dd className="tabular-nums">{pct(m.conversionRate)}</dd>
                {m.finance && (
                  <>
                    <dt className="text-muted">Net revenue</dt>
                    <dd className="tabular-nums">{formatPaise(m.finance.net)}</dd>
                  </>
                )}
                {m.checkin && (
                  <>
                    <dt className="text-muted">Checked in</dt>
                    <dd className="tabular-nums">
                      {m.checkin.checkedIn} / {m.checkin.admissible}
                    </dd>
                  </>
                )}
              </dl>
            </div>
            {result.interpretation ? (
              <div className="grid gap-3 text-sm">
                <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <Badge variant="accent">AI interpretation</Badge>
                  {result.cached ? 'Cached' : 'Generated'}{' '}
                  {new Date(result.generatedAt).toLocaleString()} · not a forecast
                </p>
                <p className="font-medium">{result.interpretation.headline}</p>
                <ul className="grid gap-2">
                  {result.interpretation.observations.map((o) => (
                    <li key={o.title}>
                      <span className="font-medium">{o.title}.</span> {o.detail}
                      {o.metrics.length > 0 && (
                        <span className="text-xs text-muted">
                          {' '}
                          (based on: {o.metrics.join(', ')})
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                <p className="font-medium">Suggestions</p>
                <ul className="grid list-disc gap-1 pl-5">
                  {result.interpretation.suggestions.map((s) => (
                    <li key={s.title}>
                      <span className="font-medium">{s.title}:</span> {s.detail}
                    </li>
                  ))}
                </ul>
                {result.interpretation.caveats.length > 0 && (
                  <p className="text-xs text-muted">
                    Caveats: {result.interpretation.caveats.join(' ')}
                  </p>
                )}
              </div>
            ) : (
              <InlineAlert variant="info" title="No AI interpretation">
                {result.aiUnavailableReason ?? 'Not available right now.'} The metrics above are
                still accurate.
              </InlineAlert>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
