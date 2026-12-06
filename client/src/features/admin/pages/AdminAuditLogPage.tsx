import type { AdminAuditEntry } from '@eventra/shared';
import { useState } from 'react';
import { useSearchParams } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { ErrorState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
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

import { adminApi, useAdminList } from '../api';

/** Searchable, read-only audit trail (entries can't be edited or deleted). */
export function AdminAuditLogPage() {
  const [params, setParams] = useSearchParams();
  const filters = {
    action: params.get('action') ?? '',
    actor: params.get('actor') ?? '',
    targetId: params.get('targetId') ?? '',
  };
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [draft, setDraft] = useState(filters);
  const { data, isPending, error, refetch } = useAdminList<AdminAuditEntry>(
    'audit',
    adminApi.auditLogs,
    {
      ...filters,
      page,
      limit: 50,
    },
  );

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Super Admin"
        title="Audit log"
        description="Every security, organization, financial and platform action. Immutable."
      />
      <form
        className="mb-4 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setParams(Object.fromEntries(Object.entries(draft).filter(([, v]) => v.trim())));
        }}
      >
        <FormField label="Action starts with">
          <Input
            value={draft.action}
            placeholder="e.g. refund."
            onChange={(e) => setDraft({ ...draft, action: e.target.value })}
          />
        </FormField>
        <FormField label="Actor email or id">
          <Input
            value={draft.actor}
            onChange={(e) => setDraft({ ...draft, actor: e.target.value })}
          />
        </FormField>
        <FormField label="Target id">
          <Input
            value={draft.targetId}
            onChange={(e) => setDraft({ ...draft, targetId: e.target.value })}
          />
        </FormField>
        <Button type="submit" variant="secondary">
          Filter
        </Button>
      </form>
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Actor</TableHead>
                  <TableHead>Target</TableHead>
                  <TableHead>Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="text-xs whitespace-nowrap">
                      {new Date(e.createdAt).toLocaleString()}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{e.action}</TableCell>
                    <TableCell className="text-xs">{e.actor?.email ?? 'system'}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {e.target ? `${e.target.type}:${e.target.id}` : '—'}
                    </TableCell>
                    <TableCell
                      className="max-w-xs truncate text-xs text-muted"
                      title={JSON.stringify(e.metadata)}
                    >
                      {Object.keys(e.metadata).length > 0 ? JSON.stringify(e.metadata) : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination
            className="mt-6"
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={(p) => setParams({ ...Object.fromEntries(params), page: String(p) })}
          />
        </>
      )}
    </PageContainer>
  );
}
