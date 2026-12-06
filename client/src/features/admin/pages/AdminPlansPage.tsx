import {
  PLAN_LIMIT_KEYS,
  formatPaise,
  parseRupeesToPaise,
  type Plan,
  type PlanLimitKey,
} from '@eventra/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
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
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { getErrorMessage } from '@/lib/api/api-error';

import { adminApi, adminKeys } from '../api';

const LIMIT_LABEL: Record<PlanLimitKey, string> = {
  maxPublishedEvents: 'Live events',
  maxTeamMembers: 'Team members (incl. pending invites)',
  maxCampaignsPerMonth: 'Email campaigns per 30 days',
};

function PlanDialog({ plan, onClose }: { plan: Plan | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    key: plan?.key ?? '',
    name: plan?.name ?? '',
    description: plan?.description ?? '',
    price: plan ? String(plan.monthlyPrice / 100) : '0',
    isActive: plan?.isActive ?? true,
    limits: Object.fromEntries(
      PLAN_LIMIT_KEYS.map((k) => [
        k,
        plan?.limits[k] === null || !plan ? '' : String(plan.limits[k]),
      ]),
    ) as Record<PlanLimitKey, string>,
  });
  const price = parseRupeesToPaise(form.price);
  const save = useMutation({
    mutationFn: () => {
      const input = {
        key: form.key,
        name: form.name,
        description: form.description || null,
        monthlyPrice: price ?? 0,
        isActive: form.isActive,
        limits: Object.fromEntries(
          PLAN_LIMIT_KEYS.map((k) => [
            k,
            form.limits[k].trim() === '' ? null : Number(form.limits[k]),
          ]),
        ) as Record<PlanLimitKey, number | null>,
      };
      return plan ? adminApi.updatePlan(plan.id, input) : adminApi.createPlan(input);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.plans });
      toast.success('Plan saved');
      onClose();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const limitsValid = PLAN_LIMIT_KEYS.every(
    (k) => form.limits[k].trim() === '' || /^\d+$/.test(form.limits[k].trim()),
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{plan ? `Edit ${plan.name}` : 'New plan'}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3">
          <FormField label="Key" required description="Lowercase identifier, can't change later.">
            <Input
              value={form.key}
              disabled={Boolean(plan)}
              onChange={(e) => setForm({ ...form, key: e.target.value })}
            />
          </FormField>
          <FormField label="Name" required>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </FormField>
          <FormField
            label="List price per month (₹)"
            description="Informational only: no automatic billing."
          >
            <Input
              inputMode="decimal"
              value={form.price}
              onChange={(e) => setForm({ ...form, price: e.target.value })}
            />
          </FormField>
          {PLAN_LIMIT_KEYS.map((k) => (
            <FormField key={k} label={LIMIT_LABEL[k]} description="Empty = unlimited">
              <Input
                inputMode="numeric"
                value={form.limits[k]}
                onChange={(e) =>
                  setForm({ ...form, limits: { ...form.limits, [k]: e.target.value } })
                }
              />
            </FormField>
          ))}
          {plan && !plan.isDefault && (
            <label className="flex items-center justify-between text-sm">
              Active (assignable)
              <Switch
                checked={form.isActive}
                onCheckedChange={(v) => setForm({ ...form, isActive: v })}
              />
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!form.key || form.name.length < 2 || price === null || !limitsValid}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            Save plan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AdminPlansPage() {
  const { data, isPending, error, refetch } = useQuery({
    queryKey: adminKeys.plans,
    queryFn: ({ signal }) => adminApi.plans(signal),
  });
  const [editing, setEditing] = useState<Plan | 'new' | null>(null);

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Super Admin"
        title="Plans"
        description="Limits enforced by the API for each organization's plan."
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus aria-hidden /> New plan
          </Button>
        }
      />
      <InlineAlert variant="info" title="No recurring billing" className="mb-6">
        Subscriptions are assigned by super admins on each organization. Eventra doesn&apos;t charge
        cards automatically; trials expire and lapsed periods are flagged past due by an hourly job.
      </InlineAlert>
      {isPending ? (
        <Skeleton className="h-48" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {data.map((p) => (
            <li key={p.id} className="grid gap-2 rounded-card border border-border p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">
                  {p.name} <span className="font-mono text-xs text-muted">{p.key}</span>
                </span>
                <span className="flex gap-1">
                  {p.isDefault && <Badge variant="accent">default</Badge>}
                  {!p.isActive && <Badge variant="neutral">inactive</Badge>}
                </span>
              </div>
              <p className="text-sm text-muted">
                {formatPaise(p.monthlyPrice)} / month · {p.subscribers} organization(s)
              </p>
              <ul className="text-sm">
                {PLAN_LIMIT_KEYS.map((k) => (
                  <li key={k}>
                    {LIMIT_LABEL[k]}: {p.limits[k] ?? 'Unlimited'}
                  </li>
                ))}
              </ul>
              <div>
                <Button size="sm" variant="outline" onClick={() => setEditing(p)}>
                  Edit
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <PlanDialog plan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
    </PageContainer>
  );
}
