import {
  TICKET_KINDS,
  formatPaise,
  parseRupeesToPaise,
  type OrganizerEvent,
  type TicketKind,
  type TicketType,
  type TicketTypeInput,
} from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Pencil, Plus, Ticket, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
import { Textarea } from '@/components/ui/textarea';
import { getErrorMessage, normalizeApiError } from '@/lib/api/api-error';
import { isoToZonedInput, zonedInputToIso } from '@/lib/zoned-time';

import { ticketsApi, useRefreshTickets, useTicketTypes } from './api';
import { KIND_LABELS, SALE_STATE } from './labels';

interface FormState {
  name: string;
  description: string;
  kind: TicketKind;
  price: string;
  capacity: string;
  salesStartAt: string;
  salesEndAt: string;
  minPerOrder: string;
  maxPerOrder: string;
  perCustomerLimit: string;
  hidden: boolean;
}

function initialState(ticket: TicketType | null, timezone: string): FormState {
  return {
    name: ticket?.name ?? '',
    description: ticket?.description ?? '',
    kind: ticket?.kind ?? 'general',
    price: ticket ? String(ticket.price / 100) : '',
    capacity: ticket ? String(ticket.capacity) : '',
    salesStartAt: isoToZonedInput(ticket?.salesStartAt, timezone),
    salesEndAt: isoToZonedInput(ticket?.salesEndAt, timezone),
    minPerOrder: String(ticket?.minPerOrder ?? 1),
    maxPerOrder: String(ticket?.maxPerOrder ?? 10),
    perCustomerLimit: ticket?.perCustomerLimit ? String(ticket.perCustomerLimit) : '',
    hidden: ticket?.visibility === 'hidden',
  };
}

type Errors = Partial<Record<keyof FormState, string>>;

/** Client-side checks for quick feedback; the API re-validates everything. */
function toInput(state: FormState, timezone: string): { input?: TicketTypeInput; errors: Errors } {
  const errors: Errors = {};
  const price = parseRupeesToPaise(state.price);
  if (!state.name.trim()) errors.name = 'Name the ticket type';
  if (price === null) errors.price = 'Enter a price in rupees, e.g. 499 or 499.50 (0 for free)';
  else if (price > 0 && price < 100) errors.price = 'Paid tickets cost at least ₹1';
  const capacity = Number(state.capacity);
  if (!Number.isInteger(capacity) || capacity < 1)
    errors.capacity = 'Enter a whole number of tickets';
  const min = Number(state.minPerOrder);
  const max = Number(state.maxPerOrder);
  if (!Number.isInteger(min) || min < 1) errors.minPerOrder = 'At least 1';
  if (!Number.isInteger(max) || max < min) errors.maxPerOrder = 'Must be at least the minimum';
  const perCustomer = state.perCustomerLimit.trim() ? Number(state.perCustomerLimit) : null;
  if (perCustomer !== null && (!Number.isInteger(perCustomer) || perCustomer < min)) {
    errors.perCustomerLimit = 'Must be at least the minimum per order';
  }
  if (Object.keys(errors).length > 0) return { errors };
  return {
    errors,
    input: {
      name: state.name.trim(),
      description: state.description.trim() || null,
      kind: state.kind,
      price: price!,
      capacity,
      salesStartAt: state.salesStartAt ? zonedInputToIso(state.salesStartAt, timezone) : null,
      salesEndAt: state.salesEndAt ? zonedInputToIso(state.salesEndAt, timezone) : null,
      minPerOrder: min,
      maxPerOrder: max,
      perCustomerLimit: perCustomer,
      visibility: state.hidden ? 'hidden' : 'visible',
    },
  };
}

function TicketDialog({
  event,
  ticket,
  onClose,
}: {
  event: OrganizerEvent;
  ticket: TicketType | null;
  onClose: () => void;
}) {
  const refresh = useRefreshTickets(event.organizationId, event.id);
  const [state, setState] = useState(() => initialState(ticket, event.timezone));
  const [errors, setErrors] = useState<Errors>({});
  const set = (patch: Partial<FormState>) => setState((s) => ({ ...s, ...patch }));
  const committed = ticket ? ticket.reservedQuantity + ticket.soldQuantity : 0;

  const save = useMutation({
    mutationFn: (input: TicketTypeInput) =>
      ticket
        ? ticketsApi.update(event.organizationId, event.id, ticket.id, {
            ...input,
            expectedVersion: ticket.version,
          })
        : ticketsApi.create(event.organizationId, event.id, input),
    onSuccess: (saved) => {
      toast.success(ticket ? `Saved ${saved.name}` : `Added ${saved.name}`);
      void refresh();
      onClose();
    },
    onError: (error) => {
      const details = normalizeApiError(error).details;
      if (Array.isArray(details)) {
        const next: Errors = {};
        for (const d of details as { path?: string; message: string }[]) {
          if (d.path && d.path in state) next[d.path as keyof FormState] = d.message;
        }
        setErrors(next);
      }
    },
  });

  const submit = () => {
    const { input, errors: found } = toInput(state, event.timezone);
    setErrors(found);
    if (input) save.mutate(input);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{ticket ? `Edit ${ticket.name}` : 'New ticket type'}</DialogTitle>
          <DialogDescription>
            Prices are in rupees. Existing bookings keep the price they paid.
            {committed > 0 && ` ${committed} already reserved or sold.`}
          </DialogDescription>
        </DialogHeader>
        {save.error && <InlineAlert variant="danger">{getErrorMessage(save.error)}</InlineAlert>}
        <form
          noValidate
          className="grid gap-5 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <FormField label="Name" required error={errors.name} className="sm:col-span-2">
            <Input
              value={state.name}
              maxLength={80}
              onChange={(e) => set({ name: e.target.value })}
            />
          </FormField>
          <FormField label="Description" className="sm:col-span-2" error={errors.description}>
            <Textarea
              rows={2}
              maxLength={500}
              value={state.description}
              onChange={(e) => set({ description: e.target.value })}
            />
          </FormField>
          <FormField label="Type">
            <Select value={state.kind} onValueChange={(kind) => set({ kind: kind as TicketKind })}>
              <SelectTrigger aria-label="Type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TICKET_KINDS.map((kind) => (
                  <SelectItem key={kind} value={kind}>
                    {KIND_LABELS[kind]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Price (₹)" required description="0 for free" error={errors.price}>
            <Input
              inputMode="decimal"
              value={state.price}
              onChange={(e) => set({ price: e.target.value })}
            />
          </FormField>
          <FormField
            label="Capacity"
            required
            description={committed > 0 ? `At least ${committed}` : undefined}
            error={errors.capacity}
          >
            <Input
              type="number"
              min={Math.max(1, committed)}
              inputMode="numeric"
              value={state.capacity}
              onChange={(e) => set({ capacity: e.target.value })}
            />
          </FormField>
          <FormField
            label="Per customer limit"
            description="Optional, across orders"
            error={errors.perCustomerLimit}
          >
            <Input
              type="number"
              min={1}
              inputMode="numeric"
              value={state.perCustomerLimit}
              onChange={(e) => set({ perCustomerLimit: e.target.value })}
            />
          </FormField>
          <FormField label="Minimum per order" error={errors.minPerOrder}>
            <Input
              type="number"
              min={1}
              inputMode="numeric"
              value={state.minPerOrder}
              onChange={(e) => set({ minPerOrder: e.target.value })}
            />
          </FormField>
          <FormField label="Maximum per order" error={errors.maxPerOrder}>
            <Input
              type="number"
              min={1}
              max={50}
              inputMode="numeric"
              value={state.maxPerOrder}
              onChange={(e) => set({ maxPerOrder: e.target.value })}
            />
          </FormField>
          <FormField
            label="Sales open"
            description={`Optional · ${event.timezone}`}
            error={errors.salesStartAt}
          >
            <Input
              type="datetime-local"
              value={state.salesStartAt}
              onChange={(e) => set({ salesStartAt: e.target.value })}
            />
          </FormField>
          <FormField
            label="Sales close"
            description="Optional · at the latest when the event ends"
            error={errors.salesEndAt}
          >
            <Input
              type="datetime-local"
              value={state.salesEndAt}
              onChange={(e) => set({ salesEndAt: e.target.value })}
            />
          </FormField>
          <label className="flex items-center justify-between gap-3 text-sm sm:col-span-2">
            <span>
              <span className="font-medium">Hidden</span>
              <span className="block text-muted">
                Not offered to buyers (e.g. for later release).
              </span>
            </span>
            <Switch
              aria-label="Hidden"
              checked={state.hidden}
              onCheckedChange={(hidden) => set({ hidden })}
            />
          </label>
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={save.isPending}>
              {ticket ? 'Save ticket type' : 'Add ticket type'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Availability({ ticket }: { ticket: TicketType }) {
  const pct = (n: number) => `${(n / ticket.capacity) * 100}%`;
  return (
    <div className="grid gap-1">
      <div
        className="flex h-2 overflow-hidden rounded-full bg-white/10"
        role="img"
        aria-label={`${ticket.soldQuantity} sold, ${ticket.reservedQuantity} reserved, ${ticket.availableQuantity} available of ${ticket.capacity}`}
      >
        <div className="bg-accent" style={{ width: pct(ticket.soldQuantity) }} />
        <div className="bg-warning" style={{ width: pct(ticket.reservedQuantity) }} />
      </div>
      <p className="text-xs text-muted">
        {ticket.soldQuantity} sold · {ticket.reservedQuantity} reserved · {ticket.availableQuantity}{' '}
        available of {ticket.capacity}
      </p>
    </div>
  );
}

/** Ticket types and inventory for one event (organizer). */
export function TicketManager({ event, canManage }: { event: OrganizerEvent; canManage: boolean }) {
  const orgId = event.organizationId;
  const { data, isPending, error, refetch } = useTicketTypes(orgId, event.id);
  const refresh = useRefreshTickets(orgId, event.id);
  const [editing, setEditing] = useState<TicketType | 'new' | null>(null);
  const editable = canManage && (event.status === 'draft' || event.status === 'published');
  const onError = (e: unknown) => toast.error(getErrorMessage(e));

  const toggle = useMutation({
    mutationFn: (t: TicketType) =>
      ticketsApi.setStatus(orgId, event.id, t.id, t.status === 'active' ? 'inactive' : 'active'),
    onSuccess: () => void refresh(),
    onError,
  });
  const remove = useMutation({
    mutationFn: (t: TicketType) => ticketsApi.remove(orgId, event.id, t.id),
    onSuccess: () => {
      toast.success('Ticket type deleted');
      void refresh();
    },
    onError,
  });
  const reorder = useMutation({
    mutationFn: (ids: string[]) => ticketsApi.reorder(orgId, event.id, ids),
    onSuccess: () => void refresh(),
    onError,
  });
  const move = (index: number, delta: -1 | 1) => {
    const ids = (data ?? []).map((t) => t.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    reorder.mutate(ids);
  };

  if (isPending) return <Skeleton className="h-32" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="font-heading text-lg font-semibold">Tickets</h3>
          <p className="text-sm text-muted">General admission, sold by quantity.</p>
        </div>
        {editable && (
          <Button variant="outline" onClick={() => setEditing('new')}>
            <Plus aria-hidden /> Add ticket type
          </Button>
        )}
      </div>
      {data.length === 0 ? (
        <EmptyState
          icon={Ticket}
          title="No tickets yet"
          description="Add at least one ticket type before publishing."
        />
      ) : (
        <ul className="grid gap-3">
          {data.map((t, index) => (
            <li key={t.id}>
              <Card>
                <CardContent className="grid gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        {t.name}
                        <Badge variant={SALE_STATE[t.saleState].variant}>
                          {SALE_STATE[t.saleState].label}
                        </Badge>
                        {t.visibility === 'hidden' && <Badge variant="outline">Hidden</Badge>}
                      </p>
                      <p className="text-sm text-muted">
                        {KIND_LABELS[t.kind]} · {t.price === 0 ? 'Free' : formatPaise(t.price)} ·{' '}
                        {t.minPerOrder}–{t.maxPerOrder} per order
                      </p>
                    </div>
                    {editable && (
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Move ${t.name} up`}
                          disabled={index === 0}
                          onClick={() => move(index, -1)}
                        >
                          <ArrowUp aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Move ${t.name} down`}
                          disabled={index === data.length - 1}
                          onClick={() => move(index, 1)}
                        >
                          <ArrowDown aria-hidden />
                        </Button>
                        <Switch
                          aria-label={`${t.name} active`}
                          checked={t.status === 'active'}
                          onCheckedChange={() => toggle.mutate(t)}
                        />
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Edit ${t.name}`}
                          onClick={() => setEditing(t)}
                        >
                          <Pencil aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Delete ${t.name}`}
                          onClick={() => remove.mutate(t)}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </div>
                    )}
                  </div>
                  <Availability ticket={t} />
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <TicketDialog
          event={event}
          ticket={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
