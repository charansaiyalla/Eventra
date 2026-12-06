import { useQuery } from '@tanstack/react-query';

import { PageContainer, PageHeader } from '@/components/common/page';
import { StatTile } from '@/components/data/stat-tile';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

import { aiApi, aiKeys } from '../api';

const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(micro < 10_000 ? 4 : 2)}`;

/** Aggregate AI usage and estimated cost (last 30 days). */
export function AdminAiUsagePage() {
  const { data, isPending, error, refetch } = useQuery({
    queryKey: aiKeys.adminUsage,
    queryFn: ({ signal }) => aiApi.adminUsage(signal),
  });
  return (
    <PageContainer>
      <PageHeader
        eyebrow="Super Admin"
        title="AI usage"
        description="Requests, tokens and estimated cost over the last 30 days. Prompts are never stored."
      />
      {isPending ? (
        <Skeleton className="h-48" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <div className="grid gap-6">
          {!data.configured && (
            <InlineAlert variant="warning" title="AI provider not configured">
              Set AI_PROVIDER=anthropic and AI_API_KEY on the API server to enable AI features.
            </InlineAlert>
          )}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile
              label="Requests"
              value={data.totals.requests}
              hint={`${data.totals.failed} failed`}
            />
            <StatTile
              label="Input tokens"
              value={data.totals.inputTokens.toLocaleString('en-IN')}
            />
            <StatTile
              label="Output tokens"
              value={data.totals.outputTokens.toLocaleString('en-IN')}
            />
            <StatTile
              label="Estimated cost"
              value={usd(data.totals.costMicroUsd)}
              hint={data.model ?? 'no model'}
            />
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Feature</TableHead>
                  <TableHead className="text-right">Requests</TableHead>
                  <TableHead className="text-right">Cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.byFeature.map((f) => (
                  <TableRow key={f.feature}>
                    <TableCell>{f.feature.replace(/_/g, ' ')}</TableCell>
                    <TableCell className="text-right tabular-nums">{f.requests}</TableCell>
                    <TableCell className="text-right tabular-nums">{usd(f.costMicroUsd)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Organization</TableHead>
                  <TableHead className="text-right">Requests</TableHead>
                  <TableHead className="text-right">Cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.topOrganizations.map((o) => (
                  <TableRow key={o.organizationId}>
                    <TableCell>{o.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{o.requests}</TableCell>
                    <TableCell className="text-right tabular-nums">{usd(o.costMicroUsd)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted">
            Status breakdown:{' '}
            {data.byStatus.map((s) => `${s.status} ${s.requests}`).join(' · ') || 'no requests'}
          </p>
        </div>
      )}
    </PageContainer>
  );
}
