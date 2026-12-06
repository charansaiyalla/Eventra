import type { CampaignAudience, CampaignStatus } from '@eventra/shared';

import type { BadgeProps } from '@/components/ui/badge';

export const AUDIENCE_LABEL: Record<CampaignAudience, string> = {
  event_attendees: 'Attendees of an event',
  past_customers: 'All past customers',
};

export const CAMPAIGN_STATUS: Record<
  CampaignStatus,
  { label: string; variant: NonNullable<BadgeProps['variant']> }
> = {
  draft: { label: 'Draft', variant: 'neutral' },
  sending: { label: 'Sending', variant: 'warning' },
  sent: { label: 'Sent', variant: 'success' },
  failed: { label: 'Failed', variant: 'danger' },
  cancelled: { label: 'Cancelled', variant: 'outline' },
};
