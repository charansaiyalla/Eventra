import type { AdminUserRow } from '@eventra/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { ErrorState } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import { getErrorMessage } from '@/lib/api/api-error';
import { useAuthStore } from '@/stores/auth-store';

import { adminApi, adminKeys, useAdminList } from '../api';
import { ReasonDialog, SearchBar } from '../components';

type Pending = 'suspend' | 'reactivate' | 'grant' | 'revoke' | null;

function UserDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const me = useAuthStore((s) => s.user?.id);
  const queryClient = useQueryClient();
  const { data, isPending, error } = useQuery({
    queryKey: adminKeys.detail('user', id),
    queryFn: ({ signal }) => adminApi.user(id, signal),
  });
  const [pending, setPending] = useState<Pending>(null);
  const act = useMutation({
    mutationFn: ({ kind, reason }: { kind: Exclude<Pending, null>; reason: string }) =>
      kind === 'suspend'
        ? adminApi.suspendUser(id, reason)
        : kind === 'reactivate'
          ? adminApi.reactivateUser(id, reason)
          : adminApi.setPlatformRole(id, kind === 'grant' ? 'super_admin' : 'user', reason),
    onSuccess: (updated) => {
      queryClient.setQueryData(adminKeys.detail('user', id), updated);
      void queryClient.invalidateQueries({ queryKey: adminKeys.all });
      toast.success('Saved');
      setPending(null);
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const self = me === id;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{data?.name ?? 'User'}</DialogTitle>
        </DialogHeader>
        {isPending ? (
          <Skeleton className="h-40" />
        ) : error ? (
          <ErrorState error={error} />
        ) : (
          <div className="grid gap-4 text-sm">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5">
              <dt className="text-muted">Email</dt>
              <dd className="break-all">{data.email}</dd>
              <dt className="text-muted">Status</dt>
              <dd>
                <Badge variant={data.status === 'active' ? 'success' : 'danger'}>
                  {data.status}
                </Badge>
                {data.suspensionReason && (
                  <span className="ml-2 text-muted">{data.suspensionReason}</span>
                )}
              </dd>
              <dt className="text-muted">Platform role</dt>
              <dd>{data.platformRole === 'super_admin' ? 'Super admin' : 'User'}</dd>
              <dt className="text-muted">Email verified</dt>
              <dd>{data.emailVerified ? 'Yes' : 'No'}</dd>
              <dt className="text-muted">Active sessions</dt>
              <dd>{data.activeSessions}</dd>
              <dt className="text-muted">Bookings</dt>
              <dd>
                {data.bookings.confirmed} confirmed of {data.bookings.total}
              </dd>
            </dl>
            {data.memberships.length > 0 && (
              <div>
                <h3 className="mb-1 font-medium">Organizations</h3>
                <ul className="grid gap-1">
                  {data.memberships.map((m) => (
                    <li key={m.organizationId}>
                      {m.organizationName} · {m.isOwner ? 'Owner' : m.role} ({m.status})
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div>
              <h3 className="mb-1 font-medium">Recent activity</h3>
              <ul className="grid max-h-40 gap-1 overflow-auto text-xs">
                {data.recentActivity.map((a) => (
                  <li key={a.id} className="flex justify-between gap-2">
                    <span className="font-mono">{a.action}</span>
                    <span className="text-muted">{new Date(a.createdAt).toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {data && !self && (
          <DialogFooter>
            {data.platformRole === 'super_admin' ? (
              <Button variant="outline" onClick={() => setPending('revoke')}>
                Remove super admin
              </Button>
            ) : (
              data.status === 'active' &&
              data.emailVerified && (
                <Button variant="outline" onClick={() => setPending('grant')}>
                  Make super admin
                </Button>
              )
            )}
            {data.status === 'active' ? (
              <Button variant="destructive" onClick={() => setPending('suspend')}>
                Suspend
              </Button>
            ) : (
              data.status === 'suspended' && (
                <Button onClick={() => setPending('reactivate')}>Reactivate</Button>
              )
            )}
          </DialogFooter>
        )}
        {self && (
          <p className="text-xs text-muted">You can&apos;t suspend or demote your own account.</p>
        )}
        {pending && (
          <ReasonDialog
            title={
              {
                suspend: 'Suspend this account?',
                reactivate: 'Reactivate this account?',
                grant: 'Grant super admin?',
                revoke: 'Remove super admin?',
              }[pending]
            }
            description={
              pending === 'suspend'
                ? 'The user is signed out everywhere and can no longer use Eventra.'
                : pending === 'grant'
                  ? 'Super admins have full platform access.'
                  : 'This change is recorded in the audit log.'
            }
            confirmLabel="Confirm"
            destructive={pending === 'suspend' || pending === 'revoke'}
            loading={act.isPending}
            onConfirm={(reason) => act.mutate({ kind: pending, reason })}
            onClose={() => setPending(null)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AdminUsersPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const status = params.get('status') ?? '';
  const { data, isPending, error, refetch } = useAdminList<AdminUserRow>('users', adminApi.users, {
    q,
    status,
    page,
    limit: 25,
  });
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Super Admin"
        title="Users"
        description="Search accounts, review activity, suspend or reactivate."
      />
      <SearchBar
        value={q}
        placeholder="Name or email"
        onSearch={(v) => setParams(v ? { q: v } : {})}
      />
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Joined</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((u) => (
                <TableRow key={u.id}>
                  <TableCell>
                    <button
                      type="button"
                      className="text-left font-medium hover:underline"
                      onClick={() => setSelected(u.id)}
                    >
                      {u.name}
                    </button>
                    <span className="block text-xs text-muted">{u.email}</span>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        u.status === 'active'
                          ? 'success'
                          : u.status === 'suspended'
                            ? 'danger'
                            : 'neutral'
                      }
                    >
                      {u.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm">
                    {u.platformRole === 'super_admin' ? 'Super admin' : 'User'}
                  </TableCell>
                  <TableCell className="text-sm text-muted">
                    {new Date(u.createdAt).toLocaleDateString()}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pagination
            className="mt-6"
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={(p) =>
              setParams({ ...(q && { q }), ...(status && { status }), page: String(p) })
            }
          />
        </>
      )}
      {selected && <UserDialog id={selected} onClose={() => setSelected(null)} />}
    </PageContainer>
  );
}
