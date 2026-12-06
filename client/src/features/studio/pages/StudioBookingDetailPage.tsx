import { formatPaise } from '@eventra/shared';
import { Link, useParams } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { ErrorState, InlineAlert, PageLoader } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { BOOKING_STATUS, PAYMENT_STATUS } from '@/features/checkout/labels';
import { TICKET_STATUS } from '@/features/my-tickets/labels';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';

import { useStudioBooking } from '../api';

/** One booking as the organizer sees it: order, payments, refunds, tickets. */
export function StudioBookingDetailPage() {
  const org = useScopedOrganization();
  const { bookingId = '' } = useParams();
  const { data: b, isPending, error, refetch } = useStudioBooking(org.id, bookingId);

  if (isPending) return <PageLoader label="Loading booking" />;
  if (error) {
    return (
      <PageContainer>
        <ErrorState error={error} title="Booking not found" onRetry={() => void refetch()} />
      </PageContainer>
    );
  }
  const money = (v: number) => formatPaise(v, b.currency);

  return (
    <PageContainer className="max-w-4xl">
      <PageHeader
        eyebrow={`Booking ${b.reference}`}
        title={b.customer.name}
        description={`${b.customer.email} · ${b.event.title}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={BOOKING_STATUS[b.status].variant}>
              {BOOKING_STATUS[b.status].label}
            </Badge>
            <span className="text-sm text-muted">{PAYMENT_STATUS[b.paymentStatus]}</span>
          </div>
        }
      />
      <div className="grid gap-6">
        {b.needsReview && (
          <InlineAlert variant="danger" title="Needs review">
            {b.reviewReason ?? 'This booking was paid but could not be fulfilled.'}
          </InlineAlert>
        )}
        <Card>
          <CardContent className="grid gap-2 text-sm">
            <h2 className="font-heading text-lg font-semibold">Order</h2>
            <ul className="grid gap-1">
              {b.items.map((i) => (
                <li key={i.ticketTypeId} className="flex justify-between">
                  <span>
                    {i.quantity} × {i.ticketName}
                  </span>
                  <span className="tabular-nums">{money(i.subtotal)}</span>
                </li>
              ))}
            </ul>
            <dl className="grid gap-1 border-t border-border pt-2">
              {b.pricing.discount > 0 && (
                <div className="flex justify-between">
                  <dt className="text-muted">
                    Discount{b.pricing.couponCode ? ` (${b.pricing.couponCode})` : ''}
                  </dt>
                  <dd className="tabular-nums">−{money(b.pricing.discount)}</dd>
                </div>
              )}
              {b.pricing.tax > 0 && (
                <div className="flex justify-between">
                  <dt className="text-muted">Tax</dt>
                  <dd className="tabular-nums">{money(b.pricing.tax)}</dd>
                </div>
              )}
              <div className="flex justify-between font-medium">
                <dt>Total</dt>
                <dd className="tabular-nums">{money(b.pricing.total)}</dd>
              </div>
              {b.refundedAmount > 0 && (
                <div className="flex justify-between text-muted">
                  <dt>Refunded</dt>
                  <dd className="tabular-nums">−{money(b.refundedAmount)}</dd>
                </div>
              )}
            </dl>
          </CardContent>
        </Card>

        {b.payments.length > 0 && (
          <Card>
            <CardContent className="grid gap-2 text-sm">
              <h2 className="font-heading text-lg font-semibold">Payments</h2>
              <ul className="grid gap-1.5">
                {b.payments.map((p) => (
                  <li key={p.id} className="flex flex-wrap justify-between gap-2">
                    <span>
                      {p.status} · {p.method ?? 'method unknown'}
                      {p.providerPaymentId && (
                        <span className="ml-1 font-mono text-xs text-muted">
                          {p.providerPaymentId}
                        </span>
                      )}
                    </span>
                    <span className="tabular-nums">{money(p.amount)}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardContent className="grid gap-2 text-sm">
            <div className="flex items-center justify-between">
              <h2 className="font-heading text-lg font-semibold">Refunds</h2>
              <Link to={`/organizer/${org.id}/refunds`} className="text-accent hover:underline">
                Refunds queue
              </Link>
            </div>
            {b.refunds.length === 0 ? (
              <p className="text-muted">No refunds.</p>
            ) : (
              <ul className="grid gap-1.5">
                {b.refunds.map((r) => (
                  <li key={r.id} className="flex justify-between gap-2">
                    <span>
                      {r.status} · {r.reason.replace(/_/g, ' ')}
                    </span>
                    <span className="tabular-nums">{money(r.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="grid gap-2 text-sm">
            <h2 className="font-heading text-lg font-semibold">Tickets</h2>
            {b.tickets.length === 0 ? (
              <p className="text-muted">No tickets issued.</p>
            ) : (
              <ul className="grid gap-1.5">
                {b.tickets.map((t) => (
                  <li key={t.ticketId} className="flex items-center justify-between gap-2">
                    <span>
                      <span className="font-mono">{t.ticketId}</span>{' '}
                      <span className="text-muted">· {t.ticketName}</span>
                    </span>
                    <Badge variant={TICKET_STATUS[t.status].variant}>
                      {TICKET_STATUS[t.status].label}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </PageContainer>
  );
}
