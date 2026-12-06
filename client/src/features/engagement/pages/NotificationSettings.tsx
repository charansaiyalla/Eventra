import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { ErrorState } from '@/components/feedback/states';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { getErrorMessage } from '@/lib/api/api-error';

import { engagementApi, engagementKeys, useNotificationPreferences } from '../api';

function Row({
  id,
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange?: (value: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="grid gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <p className="text-sm text-muted">{description}</p>
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

/** Settings → Notifications: delivery preferences and marketing consent. */
export function NotificationSettings() {
  const { data, isPending, error, refetch } = useNotificationPreferences();
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (input: Parameters<typeof engagementApi.updatePreferences>[0]) =>
      engagementApi.updatePreferences(input),
    onSuccess: (prefs) => {
      queryClient.setQueryData(engagementKeys.preferences, prefs);
      toast.success('Preferences saved');
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (isPending) return <Skeleton className="h-64" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;

  return (
    <Card>
      <CardContent className="divide-y divide-border">
        <Row
          id="pref-transactional"
          label="Bookings, tickets and refunds"
          description="Confirmations, tickets, payment problems, refunds and cancellations. Always on, by email and in the app."
          checked
          disabled
        />
        <Row
          id="pref-reviews-inapp"
          label="Review updates in the app"
          description="When your review is published or not accepted."
          checked={data.inApp.reviews}
          disabled={save.isPending}
          onChange={(v) => save.mutate({ inApp: { reviews: v } })}
        />
        <Row
          id="pref-marketing"
          label="Marketing emails from organizers"
          description={
            data.email.marketing && data.marketingConsentAt
              ? `You agreed on ${new Date(data.marketingConsentAt).toLocaleDateString()}. Organizers you booked with may email you about their events; every email has an unsubscribe link.`
              : 'Off. Turn on to let organizers you booked with email you about their events. You can unsubscribe at any time.'
          }
          checked={data.email.marketing}
          disabled={save.isPending}
          onChange={(v) => save.mutate({ email: { marketing: v } })}
        />
      </CardContent>
    </Card>
  );
}
