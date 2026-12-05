import { formatPaise, type ReservationGroup } from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import { Tag, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { getErrorMessage } from '@/lib/api/api-error';

import { bookingsApi, newIdempotencyKey, useCheckoutQuote } from './api';

/**
 * Coupon, server-computed totals and booking creation for an active hold.
 * Every amount shown comes from the API's quote; the booking request carries
 * only the hold id and the coupon code, never prices.
 */
export function CheckoutPayment({ group }: { group: ReservationGroup }) {
  const navigate = useNavigate();
  const [couponInput, setCouponInput] = useState('');
  const [couponCode, setCouponCode] = useState<string | null>(null);
  const [terms, setTerms] = useState(false);
  const key = useRef(newIdempotencyKey());
  const quote = useCheckoutQuote(group.groupId, couponCode, group.status === 'active');

  const book = useMutation({
    mutationFn: () => {
      const validCoupon = quote.data?.coupon ? couponCode : null;
      return bookingsApi.create({ groupId: group.groupId, couponCode: validCoupon }, key.current);
    },
    onSuccess: (booking) => void navigate(`/account/bookings/${booking.id}`, { replace: true }),
  });

  const q = quote.data;
  return (
    <div className="grid gap-6">
      <Card>
        <CardContent className="grid gap-3">
          <h2 className="font-heading text-lg font-semibold">Discount code</h2>
          {couponCode && q?.coupon ? (
            <div className="flex items-center justify-between rounded-card border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
              <span className="flex items-center gap-2">
                <Tag className="size-4 text-accent" aria-hidden /> {q.coupon.code} applied
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Remove discount code"
                onClick={() => {
                  setCouponCode(null);
                  setCouponInput('');
                }}
              >
                <X aria-hidden />
              </Button>
            </div>
          ) : (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const code = couponInput.trim().toUpperCase();
                setCouponCode(code || null);
              }}
            >
              <Input
                aria-label="Discount code"
                placeholder="Enter a code"
                value={couponInput}
                maxLength={30}
                onChange={(e) => setCouponInput(e.target.value)}
              />
              <Button
                type="submit"
                variant="outline"
                loading={quote.isFetching && Boolean(couponCode)}
              >
                Apply
              </Button>
            </form>
          )}
          {q?.couponError && couponCode && (
            <p role="alert" className="text-sm text-danger">
              {q.couponError.message}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-2 text-sm">
          <h2 className="mb-1 font-heading text-lg font-semibold">Payment summary</h2>
          {!q ? (
            quote.error ? (
              <InlineAlert variant="danger">{getErrorMessage(quote.error)}</InlineAlert>
            ) : (
              <Skeleton className="h-24" />
            )
          ) : (
            <dl className="grid gap-2">
              <div className="flex justify-between">
                <dt className="text-muted">Subtotal</dt>
                <dd className="tabular-nums">{formatPaise(q.subtotal, q.currency)}</dd>
              </div>
              {q.discount > 0 && (
                <div className="flex justify-between text-success">
                  <dt>Discount{q.coupon ? ` (${q.coupon.code})` : ''}</dt>
                  <dd className="tabular-nums">−{formatPaise(q.discount, q.currency)}</dd>
                </div>
              )}
              {q.tax > 0 && (
                <div className="flex justify-between">
                  <dt className="text-muted">Tax</dt>
                  <dd className="tabular-nums">{formatPaise(q.tax, q.currency)}</dd>
                </div>
              )}
              <div className="flex justify-between border-t border-border pt-3 text-base font-medium">
                <dt>Total payable</dt>
                <dd className="font-heading text-xl tabular-nums">
                  {formatPaise(q.total, q.currency)}
                </dd>
              </div>
            </dl>
          )}
        </CardContent>
      </Card>

      {book.error && <InlineAlert variant="danger">{getErrorMessage(book.error)}</InlineAlert>}

      <label className="flex items-start gap-3 text-sm">
        <Checkbox
          checked={terms}
          onCheckedChange={(on) => setTerms(on === true)}
          aria-label="I accept the terms"
        />
        <span>
          I agree to the booking terms and the organizer’s refund policy. Tickets are
          non-transferable unless the organizer says otherwise.
        </span>
      </label>
      <Button
        variant="primary"
        size="lg"
        disabled={!terms || !q || book.isPending}
        loading={book.isPending}
        onClick={() => book.mutate()}
      >
        {q && q.total === 0
          ? 'Confirm booking'
          : `Continue to payment${q ? ` · ${formatPaise(q.total, q.currency)}` : ''}`}
      </Button>
    </div>
  );
}
