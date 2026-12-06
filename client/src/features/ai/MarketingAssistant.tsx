import {
  AI_MARKETING_KIND_LABELS,
  AI_MARKETING_KINDS,
  AI_TONES,
  type AiMarketingKind,
  type AiTone,
  type MarketingCopyDraft,
} from '@eventra/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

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
import { Textarea } from '@/components/ui/textarea';
import { engagementApi, engagementKeys } from '@/features/engagement/api';
import { useEventList } from '@/features/events/api';
import { getErrorMessage } from '@/lib/api/api-error';

import { AiDraftNotice } from './AiDraftNotice';
import { aiApi, aiKeys, useOrgAiUsage } from './api';

/**
 * Drafts promotional copy. Nothing is posted or emailed from here: copy is
 * copied by hand, and an email draft can only become a campaign DRAFT, which
 * still needs the preview and the explicit send confirmation.
 */
export function MarketingAssistant({ orgId }: { orgId: string }) {
  const queryClient = useQueryClient();
  const usage = useOrgAiUsage(orgId);
  const events = useEventList(orgId, { status: 'published', page: 1 });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    kind: 'social_caption' as AiMarketingKind,
    eventId: '',
    audience: '',
    tone: 'energetic' as AiTone,
    platform: '',
    objective: '',
    variations: 2,
  });
  const [draft, setDraft] = useState<MarketingCopyDraft | null>(null);

  const generate = useMutation({
    mutationFn: () =>
      aiApi.marketing(orgId, {
        ...form,
        eventId: form.eventId || null,
        audience: form.audience || null,
        platform: form.platform || null,
        objective: form.objective || null,
      }),
    onSuccess: (d) => {
      setDraft(d);
      void queryClient.invalidateQueries({ queryKey: aiKeys.orgUsage(orgId) });
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const saveCampaign = useMutation({
    mutationFn: (v: { title: string | null; body: string }) =>
      engagementApi.createCampaign(orgId, {
        name: `AI draft: ${(v.title ?? 'Campaign').slice(0, 80)}`,
        subject: (v.title ?? 'News from us').slice(0, 120),
        body: v.body.slice(0, 5000),
        audience: form.eventId ? 'event_attendees' : 'past_customers',
        eventId: form.eventId || null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: engagementKeys.campaigns(orgId) });
      toast.success('Saved as a campaign draft. Preview it before sending.');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Sparkles aria-hidden /> AI copy assistant
      </Button>
      {open && (
        <Dialog open onOpenChange={setOpen}>
          <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Marketing assistant</DialogTitle>
              <DialogDescription>
                Drafts only. Copy what you like — nothing is posted or emailed automatically.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="What do you need?">
                <Select
                  value={form.kind}
                  onValueChange={(v) => setForm({ ...form, kind: v as AiMarketingKind })}
                >
                  <SelectTrigger aria-label="Content type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {AI_MARKETING_KINDS.map((k) => (
                      <SelectItem key={k} value={k}>
                        {AI_MARKETING_KIND_LABELS[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Event">
                <Select
                  value={form.eventId || 'none'}
                  onValueChange={(v) => setForm({ ...form, eventId: v === 'none' ? '' : v })}
                >
                  <SelectTrigger aria-label="Event">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No specific event</SelectItem>
                    {(events.data?.items ?? []).map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        {e.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Audience">
                <Input
                  value={form.audience}
                  onChange={(e) => setForm({ ...form, audience: e.target.value })}
                />
              </FormField>
              <FormField label="Platform" description="e.g. Instagram, WhatsApp">
                <Input
                  value={form.platform}
                  onChange={(e) => setForm({ ...form, platform: e.target.value })}
                />
              </FormField>
              <FormField label="Tone">
                <Select
                  value={form.tone}
                  onValueChange={(v) => setForm({ ...form, tone: v as AiTone })}
                >
                  <SelectTrigger aria-label="Tone">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {AI_TONES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Variations">
                <Select
                  value={String(form.variations)}
                  onValueChange={(v) => setForm({ ...form, variations: Number(v) })}
                >
                  <SelectTrigger aria-label="Variations">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3].map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField label="Objective" className="sm:col-span-2">
                <Textarea
                  rows={2}
                  value={form.objective}
                  onChange={(e) => setForm({ ...form, objective: e.target.value })}
                />
              </FormField>
            </div>
            {draft && (
              <div className="grid gap-3">
                <AiDraftNotice warnings={draft.warnings} />
                {draft.variations.map((v, i) => (
                  <div
                    key={`${i}-${v.body.slice(0, 10)}`}
                    className="grid gap-2 rounded-card border border-border p-3 text-sm"
                  >
                    {v.title && <p className="font-medium">{v.title}</p>}
                    <p className="whitespace-pre-line">{v.body}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          void navigator.clipboard?.writeText(
                            v.title ? `${v.title}\n\n${v.body}` : v.body,
                          );
                          toast.success('Copied');
                        }}
                      >
                        <Copy aria-hidden /> Copy
                      </Button>
                      {form.kind === 'email_draft' && (
                        <Button
                          size="sm"
                          variant="outline"
                          loading={saveCampaign.isPending}
                          onClick={() => saveCampaign.mutate(v)}
                        >
                          Save as campaign draft
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
                {draft.notes && <p className="text-xs text-muted">Note: {draft.notes}</p>}
              </div>
            )}
            <DialogFooter className="items-center">
              {usage.data && (
                <span className="mr-auto text-xs text-muted">
                  {usage.data.usedToday} / {usage.data.dailyLimit} AI requests used today
                </span>
              )}
              <Button loading={generate.isPending} onClick={() => generate.mutate()}>
                <Sparkles aria-hidden /> {draft ? 'Regenerate' : 'Generate'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
