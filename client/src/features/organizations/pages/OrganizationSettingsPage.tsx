import type { OrganizationSettings } from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Navigate } from 'react-router';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { getErrorMessage } from '@/lib/api/api-error';

import { can, orgApi, useApplyOrganization } from '../api';
import { useScopedOrganization } from '../use-scoped-organization';

const TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Los_Angeles',
  'UTC',
];
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD'];
const NOTIFICATIONS: {
  key: keyof OrganizationSettings['notifications'];
  label: string;
  hint: string;
}[] = [
  { key: 'teamChanges', label: 'Team changes', hint: 'Someone joins, leaves or changes role' },
  { key: 'bookingAlerts', label: 'Booking alerts', hint: 'New bookings and refunds' },
  {
    key: 'weeklySummary',
    label: 'Weekly summary',
    hint: 'A Monday digest of sales and attendance',
  },
];

export function OrganizationSettingsPage() {
  const org = useScopedOrganization();
  const applyOrganization = useApplyOrganization();
  const [settings, setSettings] = useState<OrganizationSettings>(org.settings);
  const dirty = JSON.stringify(settings) !== JSON.stringify(org.settings);

  const save = useMutation({
    mutationFn: () => orgApi.updateSettings(org.id, settings),
    onSuccess: (updated) => {
      applyOrganization(updated);
      toast.success('Settings saved');
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  if (!can(org, 'organization.settings.manage'))
    return <Navigate to={`/organizer/${org.id}`} replace />;

  return (
    <PageContainer className="max-w-3xl">
      <PageHeader eyebrow={org.name} title="Settings" />
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Profile visibility</CardTitle>
            <CardDescription>Who can see your organization's public page.</CardDescription>
          </CardHeader>
          <CardContent>
            <RadioGroup
              value={settings.visibility}
              onValueChange={(value) =>
                setSettings({
                  ...settings,
                  visibility: value as OrganizationSettings['visibility'],
                })
              }
              aria-label="Profile visibility"
            >
              <div className="flex items-start gap-3">
                <RadioGroupItem value="public" id="visibility-public" className="mt-0.5" />
                <Label htmlFor="visibility-public" className="grid gap-0.5 font-normal">
                  <span className="font-medium">Public</span>
                  <span className="text-muted">Anyone can view your organization profile.</span>
                </Label>
              </div>
              <div className="flex items-start gap-3">
                <RadioGroupItem value="private" id="visibility-private" className="mt-0.5" />
                <Label htmlFor="visibility-private" className="grid gap-0.5 font-normal">
                  <span className="font-medium">Private</span>
                  <span className="text-muted">Only members can see it.</span>
                </Label>
              </div>
            </RadioGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Regional</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-5 sm:grid-cols-2">
            <FormField label="Time zone">
              <Select
                value={settings.timezone}
                onValueChange={(timezone) => setSettings({ ...settings, timezone })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIMEZONES.map((tz) => (
                    <SelectItem key={tz} value={tz}>
                      {tz}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Currency">
              <Select
                value={settings.currency}
                onValueChange={(currency) => setSettings({ ...settings, currency })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Notifications</CardTitle>
            <CardDescription>Emails sent to the organization's admins.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5">
            {NOTIFICATIONS.map(({ key, label, hint }) => (
              <div key={key} className="flex items-center justify-between gap-4">
                <Label htmlFor={`notify-${key}`} className="grid gap-0.5 font-normal">
                  <span className="font-medium">{label}</span>
                  <span className="text-muted">{hint}</span>
                </Label>
                <Switch
                  id={`notify-${key}`}
                  checked={settings.notifications[key]}
                  onCheckedChange={(checked) =>
                    setSettings({
                      ...settings,
                      notifications: { ...settings.notifications, [key]: checked },
                    })
                  }
                />
              </div>
            ))}
          </CardContent>
        </Card>

        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={!dirty} onClick={() => setSettings(org.settings)}>
            Reset
          </Button>
          <Button
            variant="primary"
            disabled={!dirty}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            Save settings
          </Button>
        </div>
      </div>
    </PageContainer>
  );
}
