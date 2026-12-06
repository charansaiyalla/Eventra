import type { OrganizerEvent } from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import {
  Archive,
  Copy,
  Pencil,
  Rocket,
  ScanLine,
  Trash2,
  Undo2,
  Users,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { ErrorState, InlineAlert, PageLoader } from '@/components/feedback/states';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Textarea } from '@/components/ui/textarea';
import { can } from '@/features/organizations/api';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';
import { EventOperationsPanel } from '@/features/studio/EventOperationsPanel';
import { TicketManager } from '@/features/tickets/TicketManager';
import { getErrorMessage } from '@/lib/api/api-error';

import { eventsApi, useApplyEvent, useEventReadiness, useOrganizerEvent } from '../api';
import { EventBookingsPanel } from '../components/EventBookingsPanel';
import { EventPreview } from '../components/EventPreview';
import { EventStatusBadge } from '../components/EventStatusBadge';
import { stepForField } from '../event-form';

type Dialog = 'publish' | 'unpublish' | 'cancel' | 'archive' | 'delete' | null;

const COPY: Record<Exclude<Dialog, null>, { title: string; body: string; confirm: string }> = {
  publish: {
    title: 'Publish this event?',
    body: 'It becomes visible to everyone and open for ticket sales once tickets are on sale.',
    confirm: 'Publish',
  },
  unpublish: {
    title: 'Move back to draft?',
    body: 'It disappears from the marketplace. Not possible once tickets have been sold.',
    confirm: 'Unpublish',
  },
  cancel: {
    title: 'Cancel this event?',
    body: 'Sales stop immediately and ticket holders are notified. This cannot be undone.',
    confirm: 'Cancel event',
  },
  archive: {
    title: 'Archive this event?',
    body: 'It becomes read-only and is kept for your records.',
    confirm: 'Archive',
  },
  delete: {
    title: 'Delete this draft?',
    body: 'The draft is removed permanently.',
    confirm: 'Delete draft',
  },
};

function Actions({ event }: { event: OrganizerEvent }) {
  const org = useScopedOrganization();
  const navigate = useNavigate();
  const applyEvent = useApplyEvent(org.id);
  const readiness = useEventReadiness(org.id, event.id);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [reason, setReason] = useState('');

  const run = useMutation({
    mutationFn: async (action: Exclude<Dialog, null>) => {
      switch (action) {
        case 'publish':
          return eventsApi.publish(org.id, event.id, event.version);
        case 'unpublish':
          return eventsApi.unpublish(org.id, event.id);
        case 'cancel':
          return eventsApi.cancel(org.id, event.id, reason.trim());
        case 'archive':
          return eventsApi.archive(org.id, event.id);
        case 'delete':
          await eventsApi.remove(org.id, event.id);
          return null;
      }
    },
    onSuccess: (updated, action) => {
      setDialog(null);
      toast.success(COPY[action].confirm.replace(/^\w/, (c) => c.toUpperCase()) + ' done');
      if (updated) applyEvent(updated);
      else void navigate(`/organizer/${org.id}/events`, { replace: true });
    },
  });
  const duplicate = useMutation({
    mutationFn: () => eventsApi.duplicate(org.id, event.id),
    onSuccess: (copy) => {
      toast.success('Copy created');
      void navigate(`/organizer/${org.id}/events/${copy.id}/edit`);
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const submitReview = useMutation({
    mutationFn: () => eventsApi.submitReview(org.id, event.id),
    onSuccess: () => {
      toast.success('Submitted. Eventra will review your event.');
      void readiness.refetch();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const s = event.status;
  const ready = readiness.data?.ready ?? false;

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {can(org, 'event.update') && (s === 'draft' || s === 'published') && (
          <Button asChild variant="outline">
            <Link to="edit">
              <Pencil aria-hidden /> Edit
            </Link>
          </Button>
        )}
        {can(org, 'checkin.scan') && s === 'published' && (
          <Button asChild variant="outline">
            <Link to="check-in">
              <ScanLine aria-hidden /> Check-in
            </Link>
          </Button>
        )}
        {can(org, 'checkin.read') && s !== 'draft' && (
          <Button asChild variant="outline">
            <Link to="attendees">
              <Users aria-hidden /> Attendees
            </Link>
          </Button>
        )}
        {can(org, 'event.publish') && s === 'draft' && (
          <Button variant="primary" disabled={!ready} onClick={() => setDialog('publish')}>
            <Rocket aria-hidden /> Publish
          </Button>
        )}
        {can(org, 'event.publish') && s === 'published' && (
          <Button variant="ghost" onClick={() => setDialog('unpublish')}>
            <Undo2 aria-hidden /> Unpublish
          </Button>
        )}
        {can(org, 'event.create') && (
          <Button variant="ghost" loading={duplicate.isPending} onClick={() => duplicate.mutate()}>
            <Copy aria-hidden /> Duplicate
          </Button>
        )}
        {can(org, 'event.update') && s !== 'archived' && (
          <Button variant="ghost" onClick={() => setDialog('archive')}>
            <Archive aria-hidden /> Archive
          </Button>
        )}
        {can(org, 'event.cancel') && s === 'published' && (
          <Button variant="destructive" onClick={() => setDialog('cancel')}>
            <XCircle aria-hidden /> Cancel event
          </Button>
        )}
        {can(org, 'event.update') && s === 'draft' && (
          <Button variant="ghost" onClick={() => setDialog('delete')}>
            <Trash2 aria-hidden /> Delete
          </Button>
        )}
      </div>

      {s === 'draft' && readiness.data && !readiness.data.ready && (
        <Card className="mt-6">
          <CardContent className="grid gap-2 text-sm">
            <p className="font-medium">Complete these before publishing:</p>
            {readiness.data.issues.some((i) => i.field === 'moderation') &&
              can(org, 'event.publish') && (
                <div>
                  <Button
                    size="sm"
                    variant="outline"
                    loading={submitReview.isPending}
                    onClick={() => submitReview.mutate()}
                  >
                    Submit for review
                  </Button>
                </div>
              )}
            <ul className="grid gap-1">
              {readiness.data.issues.map((issue) => (
                <li key={issue.field + issue.message}>
                  <Link
                    className="text-danger hover:underline"
                    to={`edit?step=${stepForField(issue.field)}`}
                  >
                    • {issue.message}
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <AlertDialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDialog(null);
            run.reset();
          }
        }}
      >
        {dialog && (
          <AlertDialogContent>
            <AlertDialogTitle>{COPY[dialog].title}</AlertDialogTitle>
            <AlertDialogDescription>{COPY[dialog].body}</AlertDialogDescription>
            {run.error && <InlineAlert variant="danger">{getErrorMessage(run.error)}</InlineAlert>}
            {dialog === 'cancel' && (
              <FormField label="Reason (shared with ticket holders)" required>
                <Textarea
                  rows={3}
                  maxLength={1000}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </FormField>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel asChild>
                <Button variant="ghost">Back</Button>
              </AlertDialogCancel>
              <Button
                variant={dialog === 'publish' ? 'primary' : 'destructive'}
                loading={run.isPending}
                disabled={dialog === 'cancel' && reason.trim().length < 10}
                onClick={() => run.mutate(dialog)}
              >
                {COPY[dialog].confirm}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </>
  );
}

export function EventDetailPage() {
  const org = useScopedOrganization();
  const { eventId = '' } = useParams();
  const { data: event, isPending, error, refetch } = useOrganizerEvent(org.id, eventId);

  if (isPending) return <PageLoader label="Loading event" />;
  if (error) {
    return (
      <PageContainer>
        <ErrorState error={error} onRetry={() => void refetch()} />
      </PageContainer>
    );
  }

  return (
    <PageContainer className="max-w-5xl">
      <PageHeader
        eyebrow={
          <span className="flex items-center gap-2">
            Event <EventStatusBadge status={event.status} />
          </span>
        }
        title={event.title}
      />
      {event.status === 'cancelled' && event.cancellation && (
        <InlineAlert variant="danger" title="Cancelled" className="mb-6">
          {event.cancellation.reason}
        </InlineAlert>
      )}
      <Actions event={event} />
      {event.status !== 'draft' && (
        <section className="mt-10">
          <EventOperationsPanel orgId={org.id} eventId={event.id} />
        </section>
      )}
      {can(org, 'ticket.read') && (
        <div className="mt-8">
          <TicketManager event={event} canManage={can(org, 'ticket.manage')} />
        </div>
      )}
      {can(org, 'booking.read') && event.status !== 'draft' && (
        <div className="mt-8">
          <EventBookingsPanel
            organizationId={org.id}
            eventId={event.id}
            canRefund={can(org, 'refund.manage')}
          />
        </div>
      )}
      <div className="mt-8">
        <EventPreview event={event} />
      </div>
    </PageContainer>
  );
}
