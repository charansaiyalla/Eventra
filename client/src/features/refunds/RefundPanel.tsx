import { formatPaise, type Booking } from '@eventra/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { InlineAlert } from '@/components/feedback/states';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Textarea } from '@/components/ui/textarea';
import { checkoutKeys } from '@/features/checkout/api';
import { getErrorMessage } from '@/lib/api/api-error';

import { refundKeys, refundsApi, useBookingRefunds, useRefundEligibility } from './api';
import { REFUND_REASON, REFUND_STATUS } from './labels';

/** Cancellation eligibility, the request flow and refund history for a booking. */
export function RefundPanel({ booking }: { booking: Booking }) {
  const queryClient = useQueryClient();
  const cancellable = booking.status === 'confirmed' || booking.status === 'partially_refunded';
  const eligibility = useRefundEligibility(booking.id, cancellable);
  const refunds = useBookingRefunds(booking.id);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');

  const submit = useMutation({
    mutationFn: () => refundsApi.request(booking.id, note.trim() || null),
    onSuccess: (result) => {
      setOpen(false);
      toast.success(result.refund ? 'Cancellation requested' : 'Booking cancelled');
      void queryClient.invalidateQueries({ queryKey: checkoutKeys.booking(booking.id) });
      void queryClient.invalidateQueries({ queryKey: refundKeys.forBooking(booking.id) });
      void queryClient.invalidateQueries({ queryKey: refundKeys.eligibility(booking.id) });
    },
  });

  const e = eligibility.data;
  const history = refunds.data ?? [];
  if (!cancellable && history.length === 0) return null;

  return (
    <Card>
      <CardContent className="grid gap-4">
        <h2 className="font-heading text-lg font-semibold">Cancellation & refunds</h2>
        {cancellable && e && !e.eligible && <p className="text-sm text-muted">{e.reason}</p>}
        {cancellable && e?.eligible && (
          <div className="grid gap-3">
            <p className="text-sm">
              {e.cancelOnly
                ? 'You can cancel this free booking.'
                : `You can cancel and get ${formatPaise(e.amount, booking.pricing.currency)} back (${e.refundBps / 100}% of what's left under the organizer's policy).`}
              {!e.cancelOnly && e.requiresApproval && ' The organizer reviews requests first.'}
            </p>
            <Button variant="outline" className="justify-self-start" onClick={() => setOpen(true)}>
              <RotateCcw aria-hidden /> {e.cancelOnly ? 'Cancel booking' : 'Request a refund'}
            </Button>
          </div>
        )}

        {history.length > 0 && (
          <ul className="grid gap-2 text-sm">
            {history.map((refund) => (
              <li
                key={refund.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border p-3"
              >
                <span className="grid">
                  <span className="font-medium tabular-nums">
                    {formatPaise(refund.amount, refund.currency)}
                  </span>
                  <span className="text-xs text-muted">
                    {REFUND_REASON[refund.reason]} ·{' '}
                    {new Date(refund.createdAt).toLocaleDateString()}
                    {refund.rejectionReason && ` · ${refund.rejectionReason}`}
                  </span>
                </span>
                <Badge variant={REFUND_STATUS[refund.status].variant}>
                  {REFUND_STATUS[refund.status].label}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        {history.some((r) => r.status === 'processing') && (
          <p className="text-xs text-muted">
            Refunds show as "Refunded" once the payment provider confirms them; banks may take 5–7
            working days.
          </p>
        )}
      </CardContent>

      <AlertDialog open={open} onOpenChange={(value) => !value && setOpen(false)}>
        <AlertDialogContent>
          <AlertDialogTitle>
            {e?.cancelOnly ? 'Cancel this booking?' : 'Request a refund?'}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {e?.cancelOnly
              ? 'Your tickets will be released. This cannot be undone.'
              : `Your tickets will be released once the refund of ${formatPaise(e?.amount ?? 0, booking.pricing.currency)} is completed.`}
          </AlertDialogDescription>
          {submit.error && (
            <InlineAlert variant="danger">{getErrorMessage(submit.error)}</InlineAlert>
          )}
          {!e?.cancelOnly && (
            <FormField label="Reason (optional)">
              <Textarea
                rows={2}
                maxLength={500}
                value={note}
                onChange={(ev) => setNote(ev.target.value)}
              />
            </FormField>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="ghost">Keep booking</Button>
            </AlertDialogCancel>
            <Button
              variant="destructive"
              loading={submit.isPending}
              onClick={() => submit.mutate()}
            >
              {e?.cancelOnly ? 'Cancel booking' : 'Request refund'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
