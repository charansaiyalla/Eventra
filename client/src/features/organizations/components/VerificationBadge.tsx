import type { VerificationStatus } from '@eventra/shared';
import { BadgeCheck, Clock, ShieldAlert, ShieldQuestion } from 'lucide-react';

import { Badge } from '@/components/ui/badge';

const variants = {
  verified: { variant: 'success', label: 'Verified', icon: BadgeCheck },
  pending: { variant: 'warning', label: 'Verification pending', icon: Clock },
  rejected: { variant: 'danger', label: 'Verification rejected', icon: ShieldAlert },
  unverified: { variant: 'outline', label: 'Not verified', icon: ShieldQuestion },
} as const;

export function VerificationBadge({ status }: { status: VerificationStatus }) {
  const { variant, label, icon: Icon } = variants[status];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden /> {label}
    </Badge>
  );
}
