import type { ReportType } from '@eventra/shared';
import { Download, FileSpreadsheet } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';
import { getErrorMessage } from '@/lib/api/api-error';

import { engagementApi, useReports } from '../api';

/** CSV exports. The list only shows reports the member's permissions allow. */
export function ReportsPage() {
  const org = useScopedOrganization();
  const { data, isPending, error, refetch } = useReports(org.id);
  const [range, setRange] = useState({ from: '', to: '' });
  const [busy, setBusy] = useState<ReportType | null>(null);

  const download = async (type: ReportType) => {
    setBusy(type);
    try {
      await engagementApi.downloadReport(org.id, type, range.from, range.to);
    } catch (e) {
      toast.error(getErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Studio"
        title="Reports"
        description="Download spreadsheets (CSV). Leave the dates empty for the last 30 days; the maximum range is one year."
      />
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <FormField label="From">
          <Input
            type="date"
            value={range.from}
            onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
          />
        </FormField>
        <FormField label="To">
          <Input
            type="date"
            value={range.to}
            onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
          />
        </FormField>
      </div>
      {isPending ? (
        <Skeleton className="h-40" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.length === 0 ? (
        <EmptyState
          icon={FileSpreadsheet}
          title="No reports available"
          description="Your role doesn't include any report permissions."
        />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {data.map((r) => (
            <li key={r.type} className="grid gap-3 rounded-card border border-border p-4">
              <div>
                <p className="font-medium">{r.label}</p>
                <p className="text-sm text-muted">{r.description}</p>
              </div>
              <div>
                <Button
                  size="sm"
                  variant="outline"
                  loading={busy === r.type}
                  onClick={() => void download(r.type)}
                >
                  <Download aria-hidden /> Download CSV
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </PageContainer>
  );
}
