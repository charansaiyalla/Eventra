import {
  formatPaise,
  parseRupeesToPaise,
  type Coupon,
  type CouponDiscountType,
  type CouponInput,
  type PaginationMeta,
} from '@eventra/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, TicketPercent } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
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
import { api, requestEnvelope } from '@/lib/api/api-client';
import { getErrorMessage } from '@/lib/api/api-error';

const couponsApi = {
  list: async (orgId: string, signal?: AbortSignal) => {
    const body = await requestEnvelope<Coupon[]>({
      method: 'GET',
      url: `/organizations/${orgId}/coupons`,
      params: { limit: 50 },
      signal,
    });
    return { items: body.data, pagination: body.meta.pagination as PaginationMeta };
  },
  create: (orgId: string, input: CouponInput) =>
    api.post<Coupon>(`/organizations/${orgId}/coupons`, input),
  update: (orgId: string, id: string, input: Partial<CouponInput> & { isActive?: boolean }) =>
    api.patch<Coupon>(`/organizations/${orgId}/coupons/${id}`, input),
};

/** "10%" / "₹200 off". Percentages are stored as basis points. */
function describe(c: Pick<Coupon, 'discountType' | 'discountValue' | 'maxDiscountAmount'>): string {
  if (c.discountType === 'fixed') return `${formatPaise(c.discountValue)} off`;
  const pct = `${c.discountValue / 100}% off`;
  return c.maxDiscountAmount ? `${pct} (max ${formatPaise(c.maxDiscountAmount)})` : pct;
}

/** "12.5" -> 1250 basis points, string arithmetic only. */
function percentToBps(input: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return bps >= 1 && bps <= 10_000 ? bps : null;
}

function CouponDialog({ coupon, onClose }: { coupon: Coupon | null; onClose: () => void }) {
  const org = useScopedOrganization();
  const queryClient = useQueryClient();
  const [code, setCode] = useState(coupon?.code ?? '');
  const [type, setType] = useState<CouponDiscountType>(coupon?.discountType ?? 'percentage');
  const [value, setValue] = useState(
    coupon
      ? coupon.discountType === 'fixed'
        ? String(coupon.discountValue / 100)
        : String(coupon.discountValue / 100)
      : '',
  );
  const [maxDiscount, setMaxDiscount] = useState(
    coupon?.maxDiscountAmount ? String(coupon.maxDiscountAmount / 100) : '',
  );
  const [minPurchase, setMinPurchase] = useState(
    coupon?.minPurchaseAmount ? String(coupon.minPurchaseAmount / 100) : '',
  );
  const [limit, setLimit] = useState(
    coupon?.totalRedemptionLimit ? String(coupon.totalRedemptionLimit) : '',
  );
  const [perCustomer, setPerCustomer] = useState(String(coupon?.perCustomerLimit ?? 1));
  const [expiresAt, setExpiresAt] = useState(coupon?.expiresAt?.slice(0, 10) ?? '');
  const [localError, setLocalError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (input: CouponInput) =>
      coupon ? couponsApi.update(org.id, coupon.id, input) : couponsApi.create(org.id, input),
    onSuccess: (saved) => {
      toast.success(coupon ? `Saved ${saved.code}` : `Created ${saved.code}`);
      void queryClient.invalidateQueries({ queryKey: ['organizations', org.id, 'coupons'] });
      onClose();
    },
  });

  const submit = () => {
    const discountValue = type === 'fixed' ? parseRupeesToPaise(value) : percentToBps(value);
    if (!/^[A-Za-z0-9_-]{3,30}$/.test(code.trim()))
      return setLocalError('Codes are 3–30 letters, digits, "-" or "_"');
    if (!discountValue)
      return setLocalError(
        type === 'fixed' ? 'Enter an amount in rupees' : 'Enter a percentage between 0.01 and 100',
      );
    const max = maxDiscount.trim() ? parseRupeesToPaise(maxDiscount) : null;
    if (maxDiscount.trim() && max === null) return setLocalError('Check the maximum discount');
    const min = minPurchase.trim() ? parseRupeesToPaise(minPurchase) : 0;
    if (min === null) return setLocalError('Check the minimum order');
    setLocalError(null);
    save.mutate({
      code: code.trim().toUpperCase(),
      discountType: type,
      discountValue,
      maxDiscountAmount: type === 'percentage' ? max : null,
      minPurchaseAmount: min,
      totalRedemptionLimit: limit.trim() ? Number(limit) : null,
      perCustomerLimit: Number(perCustomer) || 1,
      expiresAt: expiresAt ? new Date(`${expiresAt}T23:59:59`).toISOString() : null,
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{coupon ? `Edit ${coupon.code}` : 'New coupon'}</DialogTitle>
          <DialogDescription>
            Applies to all your events. Discounts never go below ₹1 payable.
          </DialogDescription>
        </DialogHeader>
        {(localError || save.error) && (
          <InlineAlert variant="danger">{localError ?? getErrorMessage(save.error)}</InlineAlert>
        )}
        <form
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <FormField label="Code" required className="sm:col-span-2">
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              maxLength={30}
            />
          </FormField>
          <FormField label="Type">
            <Select value={type} onValueChange={(v) => setType(v as CouponDiscountType)}>
              <SelectTrigger aria-label="Type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="percentage">Percentage</SelectItem>
                <SelectItem value="fixed">Fixed amount</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={type === 'fixed' ? 'Amount (₹)' : 'Percent (%)'} required>
            <Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
          </FormField>
          {type === 'percentage' && (
            <FormField label="Maximum discount (₹)" description="Optional">
              <Input
                inputMode="decimal"
                value={maxDiscount}
                onChange={(e) => setMaxDiscount(e.target.value)}
              />
            </FormField>
          )}
          <FormField label="Minimum order (₹)" description="Optional">
            <Input
              inputMode="decimal"
              value={minPurchase}
              onChange={(e) => setMinPurchase(e.target.value)}
            />
          </FormField>
          <FormField label="Total uses" description="Empty = unlimited">
            <Input type="number" min={1} value={limit} onChange={(e) => setLimit(e.target.value)} />
          </FormField>
          <FormField label="Uses per customer">
            <Input
              type="number"
              min={1}
              value={perCustomer}
              onChange={(e) => setPerCustomer(e.target.value)}
            />
          </FormField>
          <FormField label="Expires on" description="Optional">
            <Input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
          </FormField>
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={save.isPending}>
              {coupon ? 'Save coupon' : 'Create coupon'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CouponsPage() {
  const org = useScopedOrganization();
  const queryClient = useQueryClient();
  const manage = can(org, 'ticket.manage');
  const [editing, setEditing] = useState<Coupon | 'new' | null>(null);
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ['organizations', org.id, 'coupons'],
    queryFn: ({ signal }) => couponsApi.list(org.id, signal),
    placeholderData: keepPreviousData,
  });
  const toggle = useMutation({
    mutationFn: (c: Coupon) => couponsApi.update(org.id, c.id, { isActive: !c.isActive }),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ['organizations', org.id, 'coupons'] }),
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  return (
    <PageContainer>
      <PageHeader
        eyebrow={org.name}
        title="Coupons"
        description="Discount codes customers enter at checkout. Limits are enforced exactly, even under rush."
        actions={
          manage && (
            <Button variant="primary" onClick={() => setEditing('new')}>
              <Plus aria-hidden /> New coupon
            </Button>
          )
        }
      />
      {isPending ? (
        <Skeleton className="h-40" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={TicketPercent}
          title="No coupons yet"
          description="Create a code to offer discounts."
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Code</TableHead>
              <TableHead>Discount</TableHead>
              <TableHead className="hidden md:table-cell">Used</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-28">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map((c) => (
              <TableRow key={c.id}>
                <TableCell className="font-mono">{c.code}</TableCell>
                <TableCell>{describe(c)}</TableCell>
                <TableCell className="hidden tabular-nums md:table-cell">
                  {c.redemptionCount}
                  {c.totalRedemptionLimit ? ` / ${c.totalRedemptionLimit}` : ''}
                </TableCell>
                <TableCell>
                  <Badge variant={c.isActive ? 'success' : 'outline'}>
                    {c.isActive ? 'Active' : 'Inactive'}
                  </Badge>
                </TableCell>
                <TableCell>
                  {manage && (
                    <div className="flex items-center justify-end gap-2">
                      <Switch
                        aria-label={`${c.code} active`}
                        checked={c.isActive}
                        onCheckedChange={() => toggle.mutate(c)}
                      />
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Edit ${c.code}`}
                        onClick={() => setEditing(c)}
                      >
                        <Pencil aria-hidden />
                      </Button>
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {editing && (
        <CouponDialog
          coupon={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </PageContainer>
  );
}
