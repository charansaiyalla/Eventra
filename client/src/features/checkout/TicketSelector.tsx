import { formatPaise, MAX_RESERVATION_ITEMS, type PublicEventDetail } from '@eventra/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Minus, Plus, Ticket } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';

import { InlineAlert } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SALE_STATE } from '@/features/tickets/labels';
import { normalizeApiError } from '@/lib/api/api-error';
import { formatEventDateTime } from '@/lib/zoned-time';
import { useAuthStore } from '@/stores/auth-store';

import { newIdempotencyKey, reservationsApi } from './api';

/**
 * Quantity selection and the "Reserve" action. Limits shown here are hints;
 * the server enforces availability, limits and sales windows atomically.
 */
export function TicketSelector({ event }: { event: PublicEventDetail }) {
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  // One key per selection: a double click or network retry returns the same hold.
  const key = useRef(newIdempotencyKey());
  const [conflict, setConflict] = useState<{ message: string; groupId?: string } | null>(null);

  const set = (ticketId: string, quantity: number) => {
    key.current = newIdempotencyKey();
    setConflict(null);
    setQuantities((current) => ({ ...current, [ticketId]: quantity }));
  };

  const items = Object.entries(quantities)
    .filter(([, quantity]) => quantity > 0)
    .map(([ticketTypeId, quantity]) => ({ ticketTypeId, quantity }));
  const subtotal = items.reduce((sum, item) => {
    const ticket = event.tickets.find((t) => t.id === item.ticketTypeId);
    return sum + (ticket ? ticket.price * item.quantity : 0);
  }, 0);

  const reserve = useMutation({
    mutationFn: () => reservationsApi.create({ items }, key.current),
    onSuccess: (group) => {
      void navigate(`/checkout/${group.groupId}`);
    },
    onError: (error) => {
      const apiError = normalizeApiError(error);
      const details = apiError.details as { groupId?: string | null } | undefined;
      setConflict({ message: apiError.message, groupId: details?.groupId ?? undefined });
      if (
        ['SOLD_OUT', 'SALES_ENDED', 'EVENT_NOT_ON_SALE', 'TICKETS_NOT_ON_SALE'].includes(
          apiError.code,
        )
      ) {
        // Availability changed: refresh what the page shows.
        void queryClient.invalidateQueries({ queryKey: ['events', 'detail', event.slug] });
        toast.error(apiError.message);
      }
    },
  });

  const onReserve = () => {
    if (!signedIn) {
      void navigate(`/login?next=${encodeURIComponent(location.pathname)}`);
      return;
    }
    reserve.mutate();
  };

  if (event.tickets.length === 0)
    return <p className="text-sm text-muted">Tickets are not on sale yet.</p>;

  return (
    <div className="grid gap-4">
      <ul className="grid gap-3">
        {event.tickets.map((ticket) => {
          const state = SALE_STATE[ticket.saleState];
          const onSale = ticket.saleState === 'on_sale' && event.available;
          const quantity = quantities[ticket.id] ?? 0;
          const max = Math.min(ticket.maxPerOrder, ticket.availableQuantity);
          const typesChosen = items.length;
          const canAdd =
            onSale && quantity < max && (quantity > 0 || typesChosen < MAX_RESERVATION_ITEMS);
          return (
            <li key={ticket.id} className="grid gap-2 rounded-card border border-border p-4">
              <div className="flex items-start justify-between gap-3">
                <span className="font-medium">{ticket.name}</span>
                <span className="font-heading text-lg font-semibold">
                  {ticket.price === 0 ? 'Free' : formatPaise(ticket.price, ticket.currency)}
                </span>
              </div>
              {ticket.description && <p className="text-sm text-muted">{ticket.description}</p>}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {!onSale && <Badge variant={state.variant}>{state.label}</Badge>}
                  {onSale && ticket.availableQuantity <= 10 && (
                    <span className="text-warning">Only {ticket.availableQuantity} left</span>
                  )}
                  {ticket.saleState === 'not_started' && ticket.salesStartAt && (
                    <span className="text-muted">
                      Opens {formatEventDateTime(ticket.salesStartAt, event.timezone)}
                    </span>
                  )}
                </div>
                {onSale && (
                  <div
                    className="flex items-center gap-2"
                    role="group"
                    aria-label={`${ticket.name} quantity`}
                  >
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={`Fewer ${ticket.name}`}
                      disabled={quantity === 0}
                      onClick={() =>
                        set(ticket.id, quantity <= ticket.minPerOrder ? 0 : quantity - 1)
                      }
                    >
                      <Minus aria-hidden />
                    </Button>
                    <span className="w-6 text-center tabular-nums" aria-live="polite">
                      {quantity}
                    </span>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={`More ${ticket.name}`}
                      disabled={!canAdd}
                      onClick={() =>
                        set(
                          ticket.id,
                          quantity === 0 ? Math.min(ticket.minPerOrder, max) : quantity + 1,
                        )
                      }
                    >
                      <Plus aria-hidden />
                    </Button>
                  </div>
                )}
              </div>
              {onSale && ticket.minPerOrder > 1 && (
                <p className="text-xs text-muted">Minimum {ticket.minPerOrder} per order</p>
              )}
            </li>
          );
        })}
      </ul>

      {conflict && (
        <InlineAlert variant="warning">
          {conflict.message}
          {conflict.groupId && (
            <>
              {' '}
              <Link to={`/checkout/${conflict.groupId}`} className="font-medium underline">
                Resume that checkout
              </Link>
            </>
          )}
        </InlineAlert>
      )}

      <div className="flex items-center justify-between text-sm">
        <span className="text-muted">Subtotal</span>
        <span className="font-heading text-lg font-semibold">{formatPaise(subtotal)}</span>
      </div>
      <Button
        variant="primary"
        size="lg"
        disabled={!event.available || items.length === 0}
        loading={reserve.isPending}
        onClick={onReserve}
      >
        <Ticket aria-hidden /> {event.available ? 'Reserve tickets' : 'Not on sale'}
      </Button>
      <p className="text-xs text-muted">Tickets are held for a few minutes while you check out.</p>
    </div>
  );
}
