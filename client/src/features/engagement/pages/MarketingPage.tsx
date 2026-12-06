import {
  CAMPAIGN_AUDIENCES,
  CAMPAIGN_LIMITS,
  formatPaise,
  type Campaign,
  type CampaignAudience,
  type CampaignPreview,
} from '@eventra/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Megaphone, Plus, Send } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { MarketingAssistant } from '@/features/ai/MarketingAssistant';
import { useEventList } from '@/features/events/api';
import { can } from '@/features/organizations/api';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';
import { getErrorMessage } from '@/lib/api/api-error';

import { engagementApi, engagementKeys, useCampaigns, useCouponPerformance } from '../api';
import { AUDIENCE_LABEL, CAMPAIGN_STATUS } from '../labels';

function NewCampaignDialog({ orgId, onClose }: { orgId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const events = useEventList(orgId, { status: 'published', page: 1 });
  const [form, setForm] = useState({
    name: '',
    subject: '',
    body: '',
    audience: 'event_attendees' as CampaignAudience,
    eventId: '',
  });
  const create = useMutation({
    mutationFn: () =>
      engagementApi.createCampaign(orgId, {
        ...form,
        eventId: form.eventId || null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: engagementKeys.campaigns(orgId) });
      toast.success('Draft saved');
      onClose();
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const needsEvent = form.audience === 'event_attendees';
  const valid =
    form.name.trim().length >= 2 &&
    form.subject.trim().length >= 3 &&
    form.body.trim().length >= 10 &&
    (!needsEvent || form.eventId);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New campaign</DialogTitle>
          <DialogDescription>
            Saved as a draft. You&apos;ll see a preview and the exact recipient count before
            sending.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <FormField label="Internal name" required>
            <Input
              value={form.name}
              maxLength={100}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </FormField>
          <FormField label="Audience" required>
            <Select
              value={form.audience}
              onValueChange={(v) => setForm({ ...form, audience: v as CampaignAudience })}
            >
              <SelectTrigger aria-label="Audience">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CAMPAIGN_AUDIENCES.map((a) => (
                  <SelectItem key={a} value={a}>
                    {AUDIENCE_LABEL[a]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField
            label={needsEvent ? 'Event' : 'Promote event (optional)'}
            required={needsEvent}
          >
            <Select
              value={form.eventId || 'none'}
              onValueChange={(v) => setForm({ ...form, eventId: v === 'none' ? '' : v })}
            >
              <SelectTrigger aria-label="Event">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">
                  {needsEvent ? 'Choose an event' : 'No event link'}
                </SelectItem>
                {(events.data?.items ?? []).map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Subject" required>
            <Input
              value={form.subject}
              maxLength={CAMPAIGN_LIMITS.subjectMax}
              onChange={(e) => setForm({ ...form, subject: e.target.value })}
            />
          </FormField>
          <FormField
            label="Message"
            required
            description="Plain text. Blank lines start new paragraphs."
          >
            <Textarea
              rows={6}
              value={form.body}
              maxLength={CAMPAIGN_LIMITS.bodyMax}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
            />
          </FormField>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!valid} loading={create.isPending} onClick={() => create.mutate()}>
            Save draft
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SendDialog({
  orgId,
  campaign,
  onClose,
}: {
  orgId: string;
  campaign: Campaign;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState<CampaignPreview | null>(null);
  const load = useMutation({
    mutationFn: () => engagementApi.previewCampaign(orgId, campaign.id),
    onSuccess: setPreview,
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const send = useMutation({
    mutationFn: (expected: number) => engagementApi.sendCampaign(orgId, campaign.id, expected),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: engagementKeys.campaigns(orgId) });
      toast.success('Sending started');
      onClose();
    },
    onError: (e) => {
      toast.error(getErrorMessage(e));
      load.mutate(); // refresh the count after RECIPIENTS_CHANGED
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Send “{campaign.name}”</DialogTitle>
          <DialogDescription>
            Only customers who agreed to marketing emails and haven&apos;t unsubscribed receive it.
          </DialogDescription>
        </DialogHeader>
        {!preview ? (
          <Button loading={load.isPending} onClick={() => load.mutate()}>
            Load preview
          </Button>
        ) : (
          <div className="grid gap-3">
            <InlineAlert
              variant={preview.eligibleRecipients > 0 ? 'info' : 'warning'}
              title={`${preview.eligibleRecipients} recipient(s)`}
            >
              {preview.excludedNoConsent} without marketing consent and{' '}
              {preview.excludedUnsubscribed} unsubscribed are excluded.
            </InlineAlert>
            <iframe
              title="Email preview"
              sandbox=""
              srcDoc={preview.html}
              className="h-80 w-full rounded-card border border-border bg-white"
            />
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!preview || preview.eligibleRecipients === 0}
            loading={send.isPending}
            onClick={() => preview && send.mutate(preview.eligibleRecipients)}
          >
            <Send aria-hidden /> Send to {preview?.eligibleRecipients ?? '…'} recipient(s)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Coupon performance and consent-based email campaigns. */
export function MarketingPage() {
  const org = useScopedOrganization();
  const allowed = can(org, 'marketing.manage');
  const coupons = useCouponPerformance(org.id);
  const campaigns = useCampaigns(org.id);
  const [creating, setCreating] = useState(false);
  const [sending, setSending] = useState<Campaign | null>(null);
  const queryClient = useQueryClient();
  const cancel = useMutation({
    mutationFn: (id: string) => engagementApi.cancelCampaign(org.id, id),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: engagementKeys.campaigns(org.id) }),
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (!allowed) {
    return (
      <PageContainer>
        <InlineAlert variant="danger" title="Access denied">
          Marketing needs the marketing.manage permission.
        </InlineAlert>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Studio"
        title="Marketing"
        description="See how your coupons perform and email customers who opted in."
        actions={
          <div className="flex flex-wrap gap-2">
            <MarketingAssistant orgId={org.id} />
            <Button onClick={() => setCreating(true)}>
              <Plus aria-hidden /> New campaign
            </Button>
          </div>
        }
      />
      <div className="grid gap-8">
        <section className="grid gap-3" aria-labelledby="campaigns-heading">
          <h2 id="campaigns-heading" className="text-h3">
            Campaigns
          </h2>
          {campaigns.isPending ? (
            <Skeleton className="h-32" />
          ) : campaigns.error ? (
            <ErrorState error={campaigns.error} onRetry={() => void campaigns.refetch()} />
          ) : campaigns.data.length === 0 ? (
            <EmptyState
              icon={Megaphone}
              title="No campaigns yet"
              description={`Email past attendees about new events. At most ${CAMPAIGN_LIMITS.sendsPerDay} sends per day.`}
            />
          ) : (
            <ul className="grid gap-2">
              {campaigns.data.map((c) => (
                <li
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border p-4"
                >
                  <span className="grid gap-0.5">
                    <span className="font-medium">{c.name}</span>
                    <span className="text-sm text-muted">
                      {AUDIENCE_LABEL[c.audience]}
                      {c.eventTitle && ` · ${c.eventTitle}`}
                    </span>
                    {c.status !== 'draft' && c.status !== 'cancelled' && (
                      <span className="text-xs text-muted tabular-nums">
                        {c.sentCount} sent · {c.skippedCount} skipped · {c.failedCount} failed of{' '}
                        {c.recipientCount}
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-2">
                    <Badge variant={CAMPAIGN_STATUS[c.status].variant}>
                      {CAMPAIGN_STATUS[c.status].label}
                    </Badge>
                    {c.status === 'draft' && (
                      <>
                        <Button size="sm" onClick={() => setSending(c)}>
                          Preview &amp; send
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => cancel.mutate(c.id)}>
                          Cancel
                        </Button>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="grid gap-3" aria-labelledby="coupons-heading">
          <h2 id="coupons-heading" className="text-h3">
            Coupon performance
          </h2>
          {coupons.isPending ? (
            <Skeleton className="h-32" />
          ) : coupons.error ? (
            <ErrorState error={coupons.error} />
          ) : coupons.data.length === 0 ? (
            <p className="text-sm text-muted">No coupons yet. Create them under Coupons.</p>
          ) : (
            <Card>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Code</TableHead>
                      <TableHead className="text-right">Redemptions</TableHead>
                      <TableHead className="text-right">Discount given</TableHead>
                      <TableHead className="text-right">Booking revenue</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {coupons.data.map((c) => (
                      <TableRow key={c.couponId}>
                        <TableCell className="font-mono">
                          {c.code} {!c.isActive && <Badge variant="neutral">inactive</Badge>}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {c.redemptions}
                          {c.limit !== null && ` / ${c.limit}`}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatPaise(c.discountGiven)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatPaise(c.bookingRevenue)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </section>
      </div>
      {creating && <NewCampaignDialog orgId={org.id} onClose={() => setCreating(false)} />}
      {sending && <SendDialog orgId={org.id} campaign={sending} onClose={() => setSending(null)} />}
    </PageContainer>
  );
}
