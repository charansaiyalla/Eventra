import {
  type EventModerationPolicy,
  type FeatureFlag,
  type PlatformSettings,
  type ReviewModerationPolicy,
} from '@eventra/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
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
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { getErrorMessage } from '@/lib/api/api-error';

import { adminApi, adminKeys } from '../api';

const FEATURE_LABEL: Record<FeatureFlag, string> = {
  reviews: 'Attendee reviews',
  campaigns: 'Organizer email campaigns',
  analyticsTracking: 'Event page analytics',
};

function Toggle({
  id,
  label,
  description,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div>
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <p className="text-sm text-muted">{description}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function SettingsForm({ initial }: { initial: PlatformSettings }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(initial);
  const save = useMutation({
    mutationFn: () =>
      adminApi.updateSettings({
        maintenanceMode: form.maintenanceMode,
        maintenanceMessage: form.maintenanceMessage,
        registrationOpen: form.registrationOpen,
        eventModeration: form.eventModeration,
        reviewModeration: form.reviewModeration,
        features: form.features,
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(adminKeys.settings, saved);
      void queryClient.invalidateQueries({ queryKey: adminKeys.platformStatus });
      toast.success('Settings saved');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  return (
    <div className="grid gap-6">
      {form.maintenanceMode && (
        <InlineAlert variant="warning" title="Maintenance mode is on">
          Customers and organizers can browse but can&apos;t make changes. Payment webhooks and the
          admin area keep working.
        </InlineAlert>
      )}
      <Card>
        <CardContent className="divide-y divide-border">
          <Toggle
            id="s-maintenance"
            label="Maintenance mode"
            description="Refuse all changes (bookings, edits) with a 503 while you work."
            checked={form.maintenanceMode}
            onChange={(v) => setForm({ ...form, maintenanceMode: v })}
          />
          <div className="py-3">
            <FormField label="Maintenance message">
              <Input
                value={form.maintenanceMessage ?? ''}
                maxLength={300}
                onChange={(e) => setForm({ ...form, maintenanceMessage: e.target.value || null })}
              />
            </FormField>
          </div>
          <Toggle
            id="s-registration"
            label="New sign-ups"
            description="When off, existing accounts still sign in."
            checked={form.registrationOpen}
            onChange={(v) => setForm({ ...form, registrationOpen: v })}
          />
          <div className="grid gap-3 py-3 sm:grid-cols-2">
            <FormField label="Event moderation">
              <Select
                value={form.eventModeration}
                onValueChange={(v) =>
                  setForm({ ...form, eventModeration: v as EventModerationPolicy })
                }
              >
                <SelectTrigger aria-label="Event moderation">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Publish freely</SelectItem>
                  <SelectItem value="pre_publish">Approve before publishing</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Review moderation">
              <Select
                value={form.reviewModeration}
                onValueChange={(v) =>
                  setForm({ ...form, reviewModeration: v as ReviewModerationPolicy })
                }
              >
                <SelectTrigger aria-label="Review moderation">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pre">Moderate before publishing</SelectItem>
                  <SelectItem value="post">Publish, moderate afterwards</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          </div>
          {(Object.keys(FEATURE_LABEL) as FeatureFlag[]).map((f) => (
            <Toggle
              key={f}
              id={`s-${f}`}
              label={FEATURE_LABEL[f]}
              description="Feature flag (takes effect within seconds)."
              checked={form.features[f]}
              onChange={(v) => setForm({ ...form, features: { ...form.features, [f]: v } })}
            />
          ))}
        </CardContent>
      </Card>
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-muted">
          {initial.updatedAt
            ? `Last changed ${new Date(initial.updatedAt).toLocaleString()}`
            : 'Defaults'}{' '}
          · every change is audited
        </span>
        <Button loading={save.isPending} onClick={() => save.mutate()}>
          Save settings
        </Button>
      </div>
    </div>
  );
}

export function AdminSettingsPage() {
  const { data, isPending, error, refetch } = useQuery({
    queryKey: adminKeys.settings,
    queryFn: ({ signal }) => adminApi.settings(signal),
  });
  return (
    <PageContainer className="max-w-3xl">
      <PageHeader
        eyebrow="Super Admin"
        title="Platform settings"
        description="Switches that apply to all of Eventra."
      />
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <SettingsForm key={data.updatedAt ?? 'defaults'} initial={data} />
      )}
    </PageContainer>
  );
}
