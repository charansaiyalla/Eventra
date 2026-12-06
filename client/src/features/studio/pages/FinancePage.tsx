import { formatPaise } from '@eventra/shared';
import { Download, IndianRupee } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';

import { DailyBarChart } from '@/components/charts/daily-bar-chart';
import { PageContainer, PageHeader } from '@/components/common/page';
import { StatTile } from '@/components/data/stat-tile';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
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
import { can } from '@/features/organizations/api';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';
import { getErrorMessage } from '@/lib/api/api-error';

import { studioApi, useFinance, useLedger, type FinanceRangeQuery } from '../api';

const DAY_RX = /^\d{4}-\d{2}-\d{2}$/;

/** Revenue reporting: gross vs captured vs refunds vs net, ledger and CSV export. */
export function FinancePage() {
  const org = useScopedOrganization();
  const [params, setParams] = useSearchParams();
  const pick = (k: string) => {
    const v = params.get(k) ?? '';
    return DAY_RX.test(v) ? v : '';
  };
  const range: FinanceRangeQuery = { from: pick('from'), to: pick('to'), eventId: '' };
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [draft, setDraft] = useState({ from: range.from, to: range.to });
  const [exporting, setExporting] = useState(false);
  const allowed = can(org, 'finance.read');
  const summary = useFinance(org.id, range, allowed);
  const ledger = useLedger(org.id, range, page, allowed);

  if (!allowed) {
    return (
      <PageContainer>
        <InlineAlert variant="danger" title="Access denied">
          Finance needs the finance.read permission.
        </InlineAlert>
      </PageContainer>
    );
  }

  const exportCsv = async () => {
    setExporting(true);
    try {
      await studioApi.exportLedger(org.id, range);
    } catch (e) {
      toast.error(getErrorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  const s = summary.data;
  const money = (v: number) => formatPaise(v, s?.currency ?? 'INR');

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Studio"
        title="Finance"
        description="Money captured by Razorpay and refunds it processed. Amounts are exact; fees appear only when configured."
        actions={
          <Button variant="outline" loading={exporting} onClick={() => void exportCsv()}>
            <Download aria-hidden /> Export CSV
          </Button>
        }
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
        {!range.from && !range.to && <span className="text-sm text-muted">Last 30 days</span>}
      </form>

      {summary.isPending ? (
        <Skeleton className="h-48" />
      ) : summary.error ? (
        <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
      ) : (
        <div className="grid gap-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile
              label="Gross sales"
              value={money(s!.grossSales)}
              hint="Ticket value before discounts"
            />
            <StatTile label="Captured" value={money(s!.captured)} hint="Paid via Razorpay" />
            <StatTile
              label="Refunded"
              value={money(s!.refunded)}
              hint={
                s!.pendingRefunds > 0 ? `${money(s!.pendingRefunds)} pending` : 'Processed refunds'
              }
            />
            <StatTile label="Net" value={money(s!.net)} hint="Captured − refunded, before fees" />
          </div>
          <Card>
            <CardContent className="grid gap-1.5 text-sm">
              <div className="flex justify-between">
                <span className="text-muted">Discounts given</span>
                <span className="tabular-nums">{money(s!.discounts)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Tax collected</span>
                <span className="tabular-nums">{money(s!.tax)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">
                  Platform fee
                  {s!.platformFeeBps !== null && ` (${(s!.platformFeeBps / 100).toFixed(2)}%)`}
                </span>
                <span className="tabular-nums">
                  {s!.platformFee === null ? 'Not configured' : `−${money(s!.platformFee)}`}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Payment provider fees</span>
                <span>See your Razorpay settlement report</span>
              </div>
              {s!.netAfterFees !== null && (
                <div className="flex justify-between font-medium">
                  <span>Net after platform fee</span>
                  <span className="tabular-nums">{money(s!.netAfterFees)}</span>
                </div>
              )}
              {s!.exceptions.count > 0 && (
                <InlineAlert variant="warning" title="Payments needing review" className="mt-2">
                  {s!.exceptions.count} captured payment(s) ({money(s!.exceptions.amount)}) could
                  not be fulfilled and are being refunded or reviewed.
                </InlineAlert>
              )}
            </CardContent>
          </Card>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardContent>
                <DailyBarChart title="Captured per day" data={s!.dailyCaptured} format={money} />
              </CardContent>
            </Card>
            <Card>
              <CardContent>
                <DailyBarChart title="Refunded per day" data={s!.dailyRefunded} format={money} />
              </CardContent>
            </Card>
          </div>
          {s!.byEvent.length > 0 && (
            <Card>
              <CardContent className="grid gap-2">
                <h2 className="font-heading text-lg font-semibold">By event</h2>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Event</TableHead>
                      <TableHead className="text-right">Tickets</TableHead>
                      <TableHead className="text-right">Captured</TableHead>
                      <TableHead className="text-right">Refunded</TableHead>
                      <TableHead className="text-right">Net</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {s!.byEvent.map((e) => (
                      <TableRow key={e.eventId}>
                        <TableCell>{e.title}</TableCell>
                        <TableCell className="text-right tabular-nums">{e.ticketsSold}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {money(e.captured)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {money(e.refunded)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{money(e.net)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      <section className="mt-8 grid gap-3" aria-labelledby="ledger-heading">
        <h2 id="ledger-heading" className="text-h3">
          Transactions
        </h2>
        {ledger.isPending ? (
          <Skeleton className="h-40" />
        ) : ledger.error ? (
          <ErrorState error={ledger.error} onRetry={() => void ledger.refetch()} />
        ) : ledger.data.items.length === 0 ? (
          <EmptyState
            icon={IndianRupee}
            title="No transactions in this period"
            description="Captured payments and processed refunds appear here."
          />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Booking</TableHead>
                  <TableHead>Event</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ledger.data.items.map((e) => (
                  <TableRow key={`${e.type}-${e.id}`}>
                    <TableCell className="text-sm">
                      {new Date(e.occurredAt).toLocaleString()}
                    </TableCell>
                    <TableCell className="text-sm capitalize">{e.type}</TableCell>
                    <TableCell>
                      <span className="font-mono text-sm">{e.bookingReference}</span>
                      <span className="block text-xs text-muted">{e.customerName}</span>
                    </TableCell>
                    <TableCell className="text-sm">{e.eventTitle}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {e.amount < 0 ? '−' : ''}
                      {money(Math.abs(e.amount))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pagination
              page={ledger.data.pagination.page}
              totalPages={ledger.data.pagination.totalPages}
              onPageChange={(next) => {
                const p = new URLSearchParams(params);
                p.set('page', String(next));
                setParams(p);
              }}
            />
          </>
        )}
      </section>
    </PageContainer>
  );
}
