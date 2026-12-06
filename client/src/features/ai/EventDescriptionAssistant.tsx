import { AI_TONES, type AiTone, type EventDescriptionDraft } from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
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
import { getErrorMessage } from '@/lib/api/api-error';

import { AiDraftNotice } from './AiDraftNotice';
import { aiApi } from './api';

export interface DescriptionContext {
  title: string;
  category: string;
  location: string;
  dateTime: string;
}

export interface CurrentContent {
  summary: string;
  description: string;
  tags: string;
}

type Field = 'summary' | 'description' | 'tags';

/**
 * Event description assistant. Facts come pre-filled from the event form and
 * stay editable; the result is a draft the organizer copies into specific
 * fields. Existing text is only replaced by an explicit "Replace" click, and
 * nothing is saved until the organizer saves the event.
 */
export function EventDescriptionAssistant({
  orgId,
  context,
  current,
  onApply,
}: {
  orgId: string;
  context: DescriptionContext;
  current: CurrentContent;
  onApply: (field: Field, value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [facts, setFacts] = useState({
    ...context,
    eventType: '',
    audience: '',
    activities: '',
    highlights: '',
    extra: '',
    language: 'English',
    tone: 'friendly' as AiTone,
  });
  const [draft, setDraft] = useState<EventDescriptionDraft | null>(null);

  const generate = useMutation({
    mutationFn: () =>
      aiApi.eventDescription(orgId, {
        title: facts.title,
        category: facts.category || null,
        eventType: facts.eventType || null,
        audience: facts.audience || null,
        location: facts.location || null,
        dateTime: facts.dateTime || null,
        activities: facts.activities || null,
        highlights: facts.highlights || null,
        tone: facts.tone,
        language: facts.language || 'English',
        context: facts.extra || null,
      }),
    onSuccess: setDraft,
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const apply = (field: Field, value: string) => {
    onApply(field, value);
    toast.success('Copied into the form. Save the event to keep it.');
  };
  const label = (field: Field, noun: string) =>
    current[field].trim() ? `Replace ${noun}` : `Use as ${noun}`;

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setFacts((f) => ({ ...f, ...context }));
          setOpen(true);
        }}
      >
        <Sparkles aria-hidden /> Write with AI
      </Button>
      {open && (
        <Dialog open onOpenChange={setOpen}>
          <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Event description assistant</DialogTitle>
              <DialogDescription>
                The AI uses only the details below as facts — add what matters, it won&apos;t invent
                venues, performers, dates or prices.
              </DialogDescription>
            </DialogHeader>
            {!draft ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label="Title" required className="sm:col-span-2">
                  <Input
                    value={facts.title}
                    onChange={(e) => setFacts({ ...facts, title: e.target.value })}
                  />
                </FormField>
                <FormField label="Category">
                  <Input
                    value={facts.category}
                    onChange={(e) => setFacts({ ...facts, category: e.target.value })}
                  />
                </FormField>
                <FormField label="Event type" description="e.g. concert, workshop">
                  <Input
                    value={facts.eventType}
                    onChange={(e) => setFacts({ ...facts, eventType: e.target.value })}
                  />
                </FormField>
                <FormField label="Location">
                  <Input
                    value={facts.location}
                    onChange={(e) => setFacts({ ...facts, location: e.target.value })}
                  />
                </FormField>
                <FormField label="Date and time">
                  <Input
                    value={facts.dateTime}
                    onChange={(e) => setFacts({ ...facts, dateTime: e.target.value })}
                  />
                </FormField>
                <FormField label="Target audience" className="sm:col-span-2">
                  <Input
                    value={facts.audience}
                    onChange={(e) => setFacts({ ...facts, audience: e.target.value })}
                  />
                </FormField>
                <FormField label="Key activities" className="sm:col-span-2">
                  <Textarea
                    rows={2}
                    value={facts.activities}
                    onChange={(e) => setFacts({ ...facts, activities: e.target.value })}
                  />
                </FormField>
                <FormField label="Highlights" className="sm:col-span-2">
                  <Textarea
                    rows={2}
                    value={facts.highlights}
                    onChange={(e) => setFacts({ ...facts, highlights: e.target.value })}
                  />
                </FormField>
                <FormField label="Tone">
                  <Select
                    value={facts.tone}
                    onValueChange={(v) => setFacts({ ...facts, tone: v as AiTone })}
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
                <FormField label="Language">
                  <Input
                    value={facts.language}
                    onChange={(e) => setFacts({ ...facts, language: e.target.value })}
                  />
                </FormField>
                <FormField label="Anything else" className="sm:col-span-2">
                  <Textarea
                    rows={2}
                    value={facts.extra}
                    onChange={(e) => setFacts({ ...facts, extra: e.target.value })}
                  />
                </FormField>
              </div>
            ) : (
              <div className="grid gap-4">
                <AiDraftNotice warnings={draft.warnings} />
                <FormField label="Short description">
                  <Textarea
                    rows={2}
                    value={draft.summary}
                    onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
                  />
                </FormField>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="justify-self-start"
                  onClick={() => apply('summary', draft.summary)}
                >
                  {label('summary', 'short description')}
                </Button>
                <FormField label="Description">
                  <Textarea
                    rows={8}
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  />
                </FormField>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="justify-self-start"
                  onClick={() => apply('description', draft.description)}
                >
                  {label('description', 'description')}
                </Button>
                <div className="grid gap-1 text-sm">
                  <p className="font-medium">Highlights</p>
                  <ul className="list-disc pl-5">
                    {draft.highlights.map((h) => (
                      <li key={h}>{h}</li>
                    ))}
                  </ul>
                  <p className="mt-2 font-medium">Why attend</p>
                  <ul className="list-disc pl-5">
                    {draft.sellingPoints.map((h) => (
                      <li key={h}>{h}</li>
                    ))}
                  </ul>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">Tags:</span> {draft.tags.join(', ')}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const merged = [
                        ...new Set([
                          ...current.tags
                            .split(',')
                            .map((t) => t.trim())
                            .filter(Boolean),
                          ...draft.tags,
                        ]),
                      ].slice(0, 10);
                      apply('tags', merged.join(', '));
                    }}
                  >
                    Add tags
                  </Button>
                </div>
                <FormField label="Social post (copy manually)">
                  <Textarea
                    rows={3}
                    value={draft.socialPost}
                    onChange={(e) => setDraft({ ...draft, socialPost: e.target.value })}
                  />
                </FormField>
              </div>
            )}
            <DialogFooter>
              {draft && (
                <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
                  Change details or tone
                </Button>
              )}
              <Button
                type="button"
                disabled={facts.title.trim().length < 3}
                loading={generate.isPending}
                onClick={() => generate.mutate()}
              >
                <Sparkles aria-hidden /> {draft ? 'Regenerate' : 'Generate draft'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
