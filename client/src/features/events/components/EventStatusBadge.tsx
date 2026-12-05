import type { EventStatus } from '@eventra/shared';

import { Badge, type BadgeProps } from '@/components/ui/badge';

const META: Record<EventStatus, { label: string; variant: BadgeProps['variant'] }> = {
  draft: { label: 'Draft', variant: 'outline' },
  published: { label: 'Published', variant: 'success' },
  cancelled: { label: 'Cancelled', variant: 'danger' },
  archived: { label: 'Archived', variant: 'neutral' },
};

export function EventStatusBadge({ status }: { status: EventStatus }) {
  const meta = META[status];
  return <Badge variant={meta.variant}>{meta.label}</Badge>;
}
