import {
  SUBSCRIPTION_STATUSES,
  type AdminOrganizationRow,
  type OrganizationVerificationDecision,
  type SubscriptionStatus,
} from '@eventra/shared';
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
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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

import { adminApi, adminKeys, useAdminList } from '../api';
import { ReasonDialog, SearchBar } from '../components';

const VERIFICATION_VARIANT = {
  unverified: 'neutral',
  pending: 'warning',
  verified: 'success',
  rejected: 'danger',
} as const;

function SubscriptionForm({ orgId, onDone }: { orgId: string; onDone: () => void }) {
  const plans = useQuery({
    queryKey: adminKeys.plans,
    queryFn: ({ signal }) => adminApi.plans(signal),
  });
  const [planId, setPlanId] = useState('');
  const [status, setStatus] = useState<SubscriptionStatus>('active');
  const [trialEndsAt, setTrialEndsAt] = useState('');
  const save = useMutation({
    mutationFn: () =>
      adminApi.setSubscription(orgId, {
        planId,
        status,
        trialEndsAt: trialEndsAt ? new Date(`${trialEndsAt}T23:59:59`).toISOString() : null,
      }),
    onSuccess: () => {
      toast.success('Subscription saved');
      onDone();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  return (
    <div className="grid gap-3 rounded-card border border-border p-3">
      <p className="text-xs text-muted">
        Assign a plan manually. Eventra does not charge automatically; collect payment outside the
        platform.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField label="Plan">
          <Select value={planId} onValueChange={setPlanId}>
            <SelectTrigger aria-label="Plan">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {(plans.data ?? [])
                .filter((p) => p.isActive)
                .map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Status">
          <Select value={status} onValueChange={(v) => setStatus(v as SubscriptionStatus)}>
            <SelectTrigger aria-label="Subscription status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SUBSCRIPTION_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {s.replace('_', ' ')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        {status === 'trial' && (
          <FormField label="Trial ends">
            <Input
              type="date"
              value={trialEndsAt}
              onChange={(e) => setTrialEndsAt(e.target.value)}
            />
          </FormField>
        )}
      </div>
      <div>
        <Button size="sm" disabled={!planId} loading={save.isPending} onClick={() => save.mutate()}>
          Save subscription
        </Button>
      </div>
    </div>
  );
}

function OrganizationDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data, isPending, error, refetch } = useQuery({
    queryKey: adminKeys.detail('organization', id),
    queryFn: ({ signal }) => adminApi.organization(id, signal),
  });
  const [pending, setPending] = useState<
    OrganizationVerificationDecision | 'suspend' | 'reactivate' | null
  >(null);
  const act = useMutation({
    mutationFn: (reason: string) =>
      pending === 'suspend' || pending === 'reactivate'
        ? adminApi.setOrganizationStatus(id, pending === 'suspend' ? 'suspended' : 'active', reason)
        : adminApi.decideVerification(id, pending!, reason || null),
    onSuccess: (updated) => {
      queryClient.setQueryData(adminKeys.detail('organization', id), updated);
      void queryClient.invalidateQueries({ queryKey: adminKeys.all });
      toast.success('Saved');
      setPending(null);
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{data?.name ?? 'Organization'}</DialogTitle>
        </DialogHeader>
        {isPending ? (
          <Skeleton className="h-48" />
        ) : error ? (
          <ErrorState error={error} />
        ) : (
          <div className="grid gap-4 text-sm">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5">
              <dt className="text-muted">Status</dt>
              <dd>
                <Badge variant={data.status === 'active' ? 'success' : 'danger'}>
                  {data.status}
                </Badge>
              </dd>
              <dt className="text-muted">Owner</dt>
              <dd className="break-all">
                {data.owner ? `${data.owner.name} · ${data.owner.email}` : '—'}
              </dd>
              <dt className="text-muted">Contact</dt>
              <dd className="break-all">{data.contactEmail ?? '—'}</dd>
              <dt className="text-muted">Verification</dt>
              <dd>
                <Badge variant={VERIFICATION_VARIANT[data.verification.status]}>
                  {data.verification.status}
                </Badge>
              </dd>
              {data.verification.details && (
                <>
                  <dt className="text-muted">Legal name</dt>
                  <dd>{data.verification.details.legalName ?? '—'}</dd>
                  <dt className="text-muted">Registration no.</dt>
                  <dd>{data.verification.details.registrationNumber ?? '—'}</dd>
                </>
              )}
              {data.verification.rejectionReason && (
                <>
                  <dt className="text-muted">Last decision</dt>
                  <dd>{data.verification.rejectionReason}</dd>
                </>
              )}
              <dt className="text-muted">Plan</dt>
              <dd>
                {data.plan.name}
                {data.plan.status && ` (${data.plan.status.replace('_', ' ')})`}
              </dd>
              <dt className="text-muted">Usage</dt>
              <dd>
                {data.usage.maxPublishedEvents} live events · {data.usage.maxTeamMembers} members ·{' '}
                {data.usage.maxCampaignsPerMonth} campaigns / 30 days
              </dd>
            </dl>
            <SubscriptionForm orgId={id} onDone={() => void refetch()} />
          </div>
        )}
        {data && (
          <DialogFooter>
            {data.verification.status === 'pending' && (
              <>
                <Button variant="outline" onClick={() => setPending('request_info')}>
                  Request info
                </Button>
                <Button variant="outline" onClick={() => setPending('reject')}>
                  Reject
                </Button>
                <Button onClick={() => setPending('approve')}>Approve</Button>
              </>
            )}
            {data.status === 'active' ? (
              <Button variant="destructive" onClick={() => setPending('suspend')}>
                Suspend
              </Button>
            ) : (
              <Button onClick={() => setPending('reactivate')}>Reactivate</Button>
            )}
          </DialogFooter>
        )}
        {pending && (
          <ReasonDialog
            title={
              {
                approve: 'Approve verification?',
                reject: 'Reject verification?',
                request_info: 'Ask for more information?',
                suspend: 'Suspend organization?',
                reactivate: 'Reactivate organization?',
              }[pending]
            }
            description={
              pending === 'request_info'
                ? 'The organizer sees your question and can resubmit.'
                : pending === 'suspend'
                  ? 'Its events disappear from the marketplace and changes are blocked.'
                  : 'Recorded in the audit log.'
            }
            optional={pending === 'approve'}
            destructive={pending === 'suspend' || pending === 'reject'}
            confirmLabel="Confirm"
            loading={act.isPending}
            onConfirm={(reason) => act.mutate(reason)}
            onClose={() => setPending(null)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AdminOrganizationsPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const verification = params.get('verification') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data, isPending, error, refetch } = useAdminList<AdminOrganizationRow>(
    'organizations',
    adminApi.organizations,
    {
      q,
      verification,
      page,
      limit: 25,
    },
  );
  const [selected, setSelected] = useState<string | null>(null);
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next);
  };

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Super Admin"
        title="Organizations"
        description="Verification queue, suspensions, plans."
      />
      <SearchBar
        value={q}
        placeholder="Name, slug or contact email"
        onSearch={(v) => set({ q: v })}
      >
        <Select
          value={verification || 'any'}
          onValueChange={(v) => set({ verification: v === 'any' ? '' : v })}
        >
          <SelectTrigger aria-label="Verification" className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any verification</SelectItem>
            {(['pending', 'verified', 'rejected', 'unverified'] as const).map((v) => (
              <SelectItem key={v} value={v}>
                {v}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SearchBar>
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Organization</TableHead>
                <TableHead>Verification</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead className="text-right">Events</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((o) => (
                <TableRow key={o.id}>
                  <TableCell>
                    <button
                      type="button"
                      className="text-left font-medium hover:underline"
                      onClick={() => setSelected(o.id)}
                    >
                      {o.name}
                    </button>
                    <span className="block text-xs text-muted">{o.members} members</span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={VERIFICATION_VARIANT[o.verificationStatus]}>
                      {o.verificationStatus}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={o.status === 'active' ? 'success' : 'danger'}>{o.status}</Badge>
                  </TableCell>
                  <TableCell className="text-sm">{o.plan.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{o.events}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pagination
            className="mt-6"
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={(p) => set({ page: String(p) })}
          />
        </>
      )}
      {selected && <OrganizationDialog id={selected} onClose={() => setSelected(null)} />}
    </PageContainer>
  );
}
