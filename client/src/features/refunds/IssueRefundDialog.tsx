import { formatPaise, parseRupeesToPaise, type OrganizerBooking } from '@eventra/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';

import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { getErrorMessage } from '@/lib/api/api-error';

import { refundsApi } from './api';

/** Organizer-initiated full or partial refund. The server caps it at what's refundable. */
export function IssueRefundDialog({
  organizationId,
  booking,
  onClose,
}: {
  organizationId: string;
  booking: OrganizerBooking;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState('');
  const [release, setRelease] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const issue = useMutation({
    mutationFn: (paise: number | undefined) =>
      refundsApi.initiate(organizationId, booking.id, {
        ...(paise !== undefined && { amount: paise }),
        releaseInventory: release,
      }),
    onSuccess: (refund) => {
      toast.success(
        refund.status === 'failed' ? 'The provider rejected the refund' : 'Refund started',
      );
      void queryClient.invalidateQueries({ queryKey: ['organizations', organizationId] });
      onClose();
    },
  });

  const submit = () => {
    if (!amount.trim()) return issue.mutate(undefined);
    const paise = parseRupeesToPaise(amount);
    if (!paise) return setLocalError('Enter an amount in rupees, e.g. 250 or 250.50');
    setLocalError(null);
    issue.mutate(paise);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Refund {booking.reference}</DialogTitle>
          <DialogDescription>
            {booking.customer.name} paid {formatPaise(booking.total, booking.currency)}. Leave the
            amount empty to refund everything that's left.
          </DialogDescription>
        </DialogHeader>
        {(localError || issue.error) && (
          <InlineAlert variant="danger">{localError ?? getErrorMessage(issue.error)}</InlineAlert>
        )}
        <FormField label="Amount (₹)" description="Optional; partial refunds allowed">
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </FormField>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={release} onCheckedChange={(on) => setRelease(on === true)} />
          Put the tickets back on sale when the refund completes
        </label>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" loading={issue.isPending} onClick={submit}>
            Issue refund
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
