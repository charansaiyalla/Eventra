import { formatPaise, type Booking } from '@eventra/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CreditCard, Loader2, ShieldCheck } from 'lucide-react';
import { useState } from 'react';

import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { checkoutKeys } from '@/features/checkout/api';
import { Countdown } from '@/features/checkout/Countdown';
import { getErrorMessage } from '@/lib/api/api-error';

import { paymentsApi, usePaymentsConfig, type CheckoutResponse } from './api';
import { openRazorpayCheckout } from './razorpay-checkout';

type Phase = 'idle' | 'opening' | 'paying' | 'verifying' | 'pending' | 'failed';

/**
 * Pay for an unpaid booking with Razorpay Checkout. The popup's success
 * callback only triggers a server check; the booking page shows what the
 * server decides (it keeps polling while a payment is being verified).
 */
export function PaymentPanel({ booking }: { booking: Booking }) {
  const queryClient = useQueryClient();
  const config = usePaymentsConfig();
  const [phase, setPhase] = useState<Phase>(
    booking.paymentStatus === 'pending' ? 'pending' : 'idle',
  );
  const [message, setMessage] = useState<string | null>(null);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: checkoutKeys.booking(booking.id) });

  const verify = useMutation({
    mutationFn: (response: CheckoutResponse) => paymentsApi.verify(response),
    onSuccess: (result) => {
      if (result.outcome === 'pending_verification') setPhase('pending');
      else if (result.outcome === 'failed') setPhase('failed');
      else setPhase('idle');
      void refresh();
    },
    onError: (error) => {
      // Our server couldn't check it right now; reconciliation will. Keep polling.
      setMessage(getErrorMessage(error));
      setPhase('pending');
      void refresh();
    },
  });

  const pay = useMutation({
    mutationFn: async () => {
      setMessage(null);
      setPhase('opening');
      const order = await paymentsApi.createOrder(booking.id);
      setPhase('paying');
      await openRazorpayCheckout(order, {
        onSuccess: (response) => {
          setPhase('verifying');
          verify.mutate(response);
        },
        onFailure: (description) => {
          setMessage(description);
          setPhase('failed');
          void refresh();
        },
        onDismiss: () => setPhase((current) => (current === 'paying' ? 'idle' : current)),
      });
    },
    onError: (error) => {
      setMessage(getErrorMessage(error));
      setPhase('failed');
    },
  });

  const payable = booking.status === 'pending_payment' || booking.status === 'payment_failed';
  if (!payable || booking.pricing.total === 0) return null;
  if (config.data && !config.data.enabled) {
    return (
      <InlineAlert variant="warning" title="Online payments aren't available">
        Payments are not configured on this server yet, so this booking can't be paid online.
      </InlineAlert>
    );
  }

  const busy = phase === 'opening' || phase === 'paying' || phase === 'verifying';
  return (
    <Card>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-heading text-lg font-semibold">Payment</h2>
          {phase !== 'pending' && (
            <Countdown
              key={booking.expiresAt}
              expiresAt={booking.expiresAt}
              serverTime={new Date().toISOString()}
              onExpire={() => void refresh()}
            />
          )}
        </div>
        {(phase === 'pending' || booking.paymentStatus === 'pending') && (
          <InlineAlert variant="info" title="Checking your payment">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="size-4 animate-spin" aria-hidden /> We're confirming it with the
              bank. This page updates on its own; you won't be charged twice.
            </span>
          </InlineAlert>
        )}
        {(phase === 'failed' || booking.status === 'payment_failed') && (
          <InlineAlert variant="danger" title="Payment didn't go through">
            {message ??
              'No money was taken for that attempt. You can try again while your tickets are held.'}
          </InlineAlert>
        )}
        {phase === 'verifying' && (
          <p role="status" className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Verifying payment…
          </p>
        )}
        <Button
          variant="primary"
          size="lg"
          loading={busy}
          disabled={busy || phase === 'pending' || booking.paymentStatus === 'pending'}
          onClick={() => pay.mutate()}
        >
          <CreditCard aria-hidden />
          {booking.status === 'payment_failed' || phase === 'failed' ? 'Try again' : 'Pay'}{' '}
          {formatPaise(booking.pricing.total, booking.pricing.currency)}
        </Button>
        <p className="flex items-center gap-1.5 text-xs text-muted">
          <ShieldCheck className="size-3.5" aria-hidden /> Secured by Razorpay. Eventra never sees
          your card or UPI details.
        </p>
      </CardContent>
    </Card>
  );
}
