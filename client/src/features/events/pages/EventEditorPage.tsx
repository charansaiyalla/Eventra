import type { ValidationIssue } from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import { Check, ChevronLeft, ChevronRight, Save } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useBlocker, useNavigate, useParams, useSearchParams } from 'react-router';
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
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { usePublicCategories } from '@/features/catalog/api';
import { LocationFields, type LocationErrors } from '@/features/locations/LocationFields';
import { can } from '@/features/organizations/api';
import { EventDescriptionAssistant } from '@/features/ai/EventDescriptionAssistant';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';
import { TicketManager } from '@/features/tickets/TicketManager';
import { VenuePicker } from '@/features/venues/VenuePicker';
import { getErrorMessage, normalizeApiError } from '@/lib/api/api-error';
import { cn } from '@/lib/utils';
import { COMMON_TIME_ZONES } from '@/lib/zoned-time';

import { eventsApi, useApplyEvent, useEventReadiness, useOrganizerEvent } from '../api';
import { EventMediaManager } from '../components/EventMediaManager';
import { RefundRulesFields } from '../components/RefundRulesFields';
import { EventPreview } from '../components/EventPreview';
import {
  WIZARD_STEPS,
  defaultEventValues,
  inputFromValues,
  stepForField,
  valuesFromEvent,
  type EventFormValues,
  type WizardStep,
} from '../event-form';

const NONE = '__none__';

/** Server validation issues keyed by field path (shown next to the fields). */
function issuesByPath(error: unknown): Record<string, string> {
  const apiError = normalizeApiError(error);
  const details = (apiError.details ?? []) as (
    ValidationIssue | { field: string; message: string }
  )[];
  const out: Record<string, string> = {};
  if (!Array.isArray(details)) return out;
  for (const issue of details) {
    const path = 'path' in issue ? issue.path : issue.field;
    if (path && !out[path]) out[path] = issue.message;
  }
  return out;
}

export function EventEditorPage() {
  const org = useScopedOrganization();
  const { eventId } = useParams();
  const existing = useOrganizerEvent(org.id, eventId);

  if (eventId && existing.isPending) return <PageLoader label="Loading event" />;
  if (eventId && existing.error) {
    return (
      <PageContainer>
        <ErrorState error={existing.error} onRetry={() => void existing.refetch()} />
      </PageContainer>
    );
  }
  // Key by id so switching from "new" to the created event remounts with fresh defaults.
  return <EventWizard key={eventId ?? 'new'} initial={existing.data ?? null} />;
}

function EventWizard({ initial }: { initial: Parameters<typeof valuesFromEvent>[0] | null }) {
  const org = useScopedOrganization();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const applyEvent = useApplyEvent(org.id);
  const categories = usePublicCategories();
  const readiness = useEventReadiness(org.id, initial?.id);
  const [savedEvent, setEvent] = useState(initial);
  // The cache also receives media / lifecycle changes made elsewhere; prefer it.
  const live = useOrganizerEvent(org.id, savedEvent?.id);
  const event = live.data ?? savedEvent;
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const readOnly = event !== null && !['draft', 'published'].includes(event.status);
  const canEdit = event ? can(org, 'event.update') : can(org, 'event.create');

  const step = WIZARD_STEPS.find((s) => s.key === params.get('step'))?.key ?? 'basics';
  const stepIndex = WIZARD_STEPS.findIndex((s) => s.key === step);
  const goTo = (next: WizardStep) =>
    setParams(
      (current) => {
        const copy = new URLSearchParams(current);
        copy.set('step', next);
        return copy;
      },
      { replace: true },
    );

  const form = useForm<EventFormValues>({
    defaultValues: initial ? valuesFromEvent(initial) : defaultEventValues(),
  });
  const categoryId = useWatch({ control: form.control, name: 'categoryId' });
  const hasLocation = useWatch({ control: form.control, name: 'hasLocation' });
  const roots = useMemo(() => categories.data ?? [], [categories.data]);
  const subcategories = useMemo(
    () => roots.find((root) => root.id === categoryId)?.children ?? [],
    [roots, categoryId],
  );

  /** Facts from the form the AI assistant may use (all editable in its dialog). */
  const aiContext = () => {
    const v = form.getValues();
    const category = roots.find((r) => r.id === v.categoryId)?.name ?? '';
    const loc = v.hasLocation ? v.location : null;
    return {
      title: v.title,
      category,
      location: loc
        ? loc.type === 'online'
          ? 'Online'
          : [loc.venueName, loc.city].filter(Boolean).join(', ')
        : '',
      dateTime: v.startsAt ? `${v.startsAt.replace('T', ' ')} (${v.timezone})` : '',
    };
  };

  // Warn before leaving with unsaved changes (in-app navigation).
  const dirty = form.formState.isDirty;
  // Set right before our own navigation after a successful save.
  const allowLeave = useRef(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !allowLeave.current && dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  const save = useMutation({
    mutationFn: (values: EventFormValues) => {
      const input = inputFromValues(values);
      return event
        ? eventsApi.update(org.id, event.id, { ...input, expectedVersion: event.version })
        : eventsApi.create(org.id, input);
    },
    onSuccess: (saved) => {
      setFieldErrors({});
      applyEvent(saved);
      setEvent(saved);
      form.reset(valuesFromEvent(saved));
      toast.success('Draft saved');
      if (!initial) {
        allowLeave.current = true;
        void navigate(`/organizer/${org.id}/events/${saved.id}/edit?step=${step}`, {
          replace: true,
        });
      }
    },
    onError: (error) => {
      const errors = issuesByPath(error);
      setFieldErrors(errors);
      const first = Object.keys(errors)[0];
      if (first) goTo(stepForField(first));
    },
  });

  const submit = () =>
    void form.handleSubmit((values) => {
      if (!values.title.trim()) {
        form.setError('title', { message: 'Give the event a title to save it' });
        goTo('basics');
        return;
      }
      save.mutate(values);
    })();

  const err = (path: string) => fieldErrors[path] ?? fieldErrors[path.replace(/^policies\./, '')];
  const locationErrors: LocationErrors = Object.fromEntries(
    Object.entries(fieldErrors)
      .filter(([key]) => key.startsWith('location.'))
      .map(([key, message]) => [key.slice('location.'.length), message]),
  );

  return (
    <PageContainer className="max-w-4xl">
      <PageHeader
        eyebrow={event ? 'Edit event' : 'New event'}
        title={event?.title ?? 'Create an event'}
        description="Save a draft any time; publishing checks everything is complete."
        actions={
          canEdit &&
          !readOnly && (
            <Button variant="primary" loading={save.isPending} onClick={submit}>
              <Save aria-hidden /> Save draft
            </Button>
          )
        }
      />

      {readOnly && (
        <InlineAlert variant="warning">
          This event is {event?.status} and can no longer be edited.
        </InlineAlert>
      )}
      {!canEdit && (
        <InlineAlert variant="warning">You can view this event but not edit it.</InlineAlert>
      )}
      {save.error && Object.keys(fieldErrors).length === 0 && (
        <InlineAlert variant="danger">{getErrorMessage(save.error)}</InlineAlert>
      )}

      <nav aria-label="Steps" className="my-6">
        <ol className="flex flex-wrap gap-2">
          {WIZARD_STEPS.map((s, index) => {
            const hasError = Object.keys(fieldErrors).some((path) => stepForField(path) === s.key);
            return (
              <li key={s.key}>
                <button
                  type="button"
                  onClick={() => goTo(s.key)}
                  aria-current={s.key === step ? 'step' : undefined}
                  className={cn(
                    'flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors',
                    s.key === step
                      ? 'border-accent bg-accent-soft text-foreground'
                      : 'border-border text-muted hover:text-foreground',
                    hasError && 'border-danger/60',
                  )}
                >
                  <span className="grid size-5 place-items-center rounded-full bg-white/10 text-xs">
                    {index < stepIndex ? <Check className="size-3" aria-hidden /> : index + 1}
                  </span>
                  {s.label}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <fieldset disabled={readOnly || !canEdit} className="grid gap-6">
          {step === 'basics' && (
            <Card>
              <CardContent className="grid gap-5">
                <FormField
                  label="Title"
                  required
                  error={form.formState.errors.title?.message ?? err('title')}
                >
                  <Input maxLength={120} {...form.register('title')} />
                </FormField>
                <FormField
                  label="Short description"
                  description="One or two lines shown on event cards (max 280)."
                  error={err('summary')}
                >
                  <Textarea rows={2} maxLength={280} {...form.register('summary')} />
                </FormField>
                <div className="grid gap-5 sm:grid-cols-2">
                  <FormField label="Category" error={err('categoryId')}>
                    <Controller
                      control={form.control}
                      name="categoryId"
                      render={({ field }) => (
                        <Select
                          value={field.value || NONE}
                          onValueChange={(value) => {
                            field.onChange(value === NONE ? '' : value);
                            form.setValue('subcategoryId', '', { shouldDirty: true });
                          }}
                        >
                          <SelectTrigger aria-label="Category">
                            <SelectValue placeholder="Choose a category" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={NONE}>Choose a category</SelectItem>
                            {roots.map((c) => (
                              <SelectItem key={c.id} value={c.id}>
                                {c.name}
                              </SelectItem>
                            ))}
                            {event?.category && !roots.some((c) => c.id === event.category!.id) && (
                              <SelectItem value={event.category.id}>
                                {event.category.name} (inactive)
                              </SelectItem>
                            )}
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </FormField>
                  <FormField
                    label="Subcategory"
                    description="Optional"
                    error={err('subcategoryId')}
                  >
                    <Controller
                      control={form.control}
                      name="subcategoryId"
                      render={({ field }) => (
                        <Select
                          value={field.value || NONE}
                          disabled={subcategories.length === 0}
                          onValueChange={(value) => field.onChange(value === NONE ? '' : value)}
                        >
                          <SelectTrigger aria-label="Subcategory">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={NONE}>None</SelectItem>
                            {subcategories.map((c) => (
                              <SelectItem key={c.id} value={c.id}>
                                {c.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </FormField>
                </div>
                <FormField
                  label="Tags"
                  description="Comma separated, up to 10 (help people find it)"
                  error={err('tags')}
                >
                  <Input {...form.register('tags')} />
                </FormField>
                <label className="flex items-center justify-between gap-4 text-sm">
                  <span>
                    <span className="font-medium">Unlisted</span>
                    <span className="block text-muted">
                      Only people with the link can find it (not in search).
                    </span>
                  </span>
                  <Controller
                    control={form.control}
                    name="visibility"
                    render={({ field }) => (
                      <Switch
                        aria-label="Unlisted"
                        checked={field.value === 'unlisted'}
                        onCheckedChange={(on) => field.onChange(on ? 'unlisted' : 'public')}
                      />
                    )}
                  />
                </label>
              </CardContent>
            </Card>
          )}

          {step === 'details' && (
            <Card>
              <CardContent className="grid gap-5">
                {can(org, 'event.update') && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-dashed border-border p-3 text-sm">
                    <span className="text-muted">
                      Stuck on words? Draft a description from your details, then edit it.
                    </span>
                    <EventDescriptionAssistant
                      orgId={org.id}
                      context={aiContext()}
                      current={{
                        summary: form.getValues('summary'),
                        description: form.getValues('description'),
                        tags: form.getValues('tags'),
                      }}
                      onApply={(field, value) =>
                        form.setValue(field, value, { shouldDirty: true, shouldValidate: true })
                      }
                    />
                  </div>
                )}
                <FormField
                  label="Description"
                  description="What attendees can expect (at least 30 characters to publish)."
                  error={err('description')}
                >
                  <Textarea rows={10} maxLength={10000} {...form.register('description')} />
                </FormField>
                <FormField
                  label="Minimum age"
                  description="Leave empty for all ages"
                  error={err('policies.ageLimit')}
                >
                  <Input
                    type="number"
                    min={0}
                    max={99}
                    inputMode="numeric"
                    {...form.register('ageLimit')}
                  />
                </FormField>
                <FormField label="Refund policy" error={err('policies.refundPolicyText')}>
                  <Textarea rows={3} maxLength={2000} {...form.register('refundPolicyText')} />
                </FormField>
                <FormField label="Additional information" error={err('policies.additionalInfo')}>
                  <Textarea rows={3} maxLength={2000} {...form.register('additionalInfo')} />
                </FormField>
                <RefundRulesFields control={form.control} register={form.register} />
                {err('policies.refundRules.tiers') && (
                  <p role="alert" className="text-sm text-danger">
                    {err('policies.refundRules.tiers')}
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {step === 'schedule' && (
            <Card>
              <CardContent className="grid gap-5 sm:grid-cols-2">
                <FormField
                  label="Time zone"
                  className="sm:col-span-2"
                  description="Times below are in this zone."
                  error={err('timezone')}
                >
                  <Controller
                    control={form.control}
                    name="timezone"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger aria-label="Time zone">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {[...new Set([field.value, ...COMMON_TIME_ZONES])].map((tz) => (
                            <SelectItem key={tz} value={tz}>
                              {tz}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </FormField>
                <FormField label="Starts" required error={err('startsAt')}>
                  <Input type="datetime-local" {...form.register('startsAt')} />
                </FormField>
                <FormField label="Ends" required error={err('endsAt')}>
                  <Input type="datetime-local" {...form.register('endsAt')} />
                </FormField>
                <FormField
                  label="Ticket sales open"
                  description="Empty: as soon as published"
                  error={err('salesStartAt')}
                >
                  <Input type="datetime-local" {...form.register('salesStartAt')} />
                </FormField>
                <FormField
                  label="Ticket sales close"
                  description="Empty: when the event ends"
                  error={err('salesEndAt')}
                >
                  <Input type="datetime-local" {...form.register('salesEndAt')} />
                </FormField>
              </CardContent>
            </Card>
          )}

          {step === 'location' && (
            <Card>
              <CardContent className="grid gap-5">
                {err('location') && <InlineAlert variant="danger">{err('location')}</InlineAlert>}
                {!hasLocation ? (
                  <div className="grid justify-items-start gap-3">
                    <p className="text-muted">No location yet.</p>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => form.setValue('hasLocation', true, { shouldDirty: true })}
                    >
                      Add location
                    </Button>
                  </div>
                ) : (
                  <Controller
                    control={form.control}
                    name="location"
                    render={({ field }) => (
                      <LocationFields
                        value={field.value}
                        onChange={field.onChange}
                        errors={locationErrors}
                        hideAddress={Boolean(field.value.venueId)}
                        beforeAddress={
                          <VenuePicker
                            organizationId={org.id}
                            value={field.value}
                            onChange={field.onChange}
                          />
                        }
                      />
                    )}
                  />
                )}
              </CardContent>
            </Card>
          )}
        </fieldset>

        {step === 'media' &&
          (event ? (
            <EventMediaManager event={event} disabled={readOnly || !canEdit} />
          ) : (
            <InlineAlert variant="info">
              Save the draft first, then add a cover image and gallery.
            </InlineAlert>
          ))}

        {step === 'tickets' &&
          (event ? (
            <TicketManager event={event} canManage={can(org, 'ticket.manage')} />
          ) : (
            <InlineAlert variant="info">Save the draft first, then add ticket types.</InlineAlert>
          ))}

        {step === 'review' && (
          <div className="grid gap-6">
            {!event ? (
              <InlineAlert variant="info">
                Save the draft to see the preview and what's left before publishing.
              </InlineAlert>
            ) : (
              <>
                {form.formState.isDirty && (
                  <InlineAlert variant="warning">
                    You have unsaved changes. Save to update the preview.
                  </InlineAlert>
                )}
                {readiness.data && (
                  <Card>
                    <CardContent className="grid gap-3">
                      <h2 className="font-heading text-lg font-semibold">
                        {readiness.data.ready ? 'Ready to publish' : 'Before you can publish'}
                      </h2>
                      <ul className="grid gap-1.5 text-sm">
                        {readiness.data.issues.map((issue) => (
                          <li key={issue.field + issue.message}>
                            <button
                              type="button"
                              className="text-left text-danger hover:underline"
                              onClick={() => goTo(stepForField(issue.field))}
                            >
                              • {issue.message}
                            </button>
                          </li>
                        ))}
                        {readiness.data.warnings.map((w) => (
                          <li key={w.field} className="text-warning">
                            • {w.message}
                          </li>
                        ))}
                      </ul>
                      <Button
                        variant="outline"
                        className="justify-self-start"
                        onClick={() => void navigate(`/organizer/${org.id}/events/${event.id}`)}
                      >
                        Go to publishing
                      </Button>
                    </CardContent>
                  </Card>
                )}
                <EventPreview event={event} />
              </>
            )}
          </div>
        )}

        <div className="mt-6 flex justify-between">
          <Button
            type="button"
            variant="ghost"
            disabled={stepIndex === 0}
            onClick={() => goTo(WIZARD_STEPS[stepIndex - 1]!.key)}
          >
            <ChevronLeft aria-hidden /> Back
          </Button>
          {stepIndex < WIZARD_STEPS.length - 1 && (
            <Button
              type="button"
              variant="outline"
              onClick={() => goTo(WIZARD_STEPS[stepIndex + 1]!.key)}
            >
              Next <ChevronRight aria-hidden />
            </Button>
          )}
        </div>
      </form>

      <AlertDialog open={blocker.state === 'blocked'}>
        <AlertDialogContent>
          <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
          <AlertDialogDescription>
            Your unsaved changes to this event will be lost.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="ghost" onClick={() => blocker.reset?.()}>
                Keep editing
              </Button>
            </AlertDialogCancel>
            <Button variant="destructive" onClick={() => blocker.proceed?.()}>
              Discard changes
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageContainer>
  );
}
