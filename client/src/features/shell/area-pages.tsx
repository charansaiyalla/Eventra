import { ShieldCheck } from 'lucide-react';

import { AreaHomePage } from './AreaHomePage';

export function AdminHomePage() {
  return (
    <AreaHomePage
      eyebrow="Super Admin"
      title="Platform overview"
      description="Platform-wide administration for Eventra staff."
      icon={ShieldCheck}
      emptyTitle="Administration tools are coming"
      emptyDescription="Organization verification review and platform metrics will appear here."
    />
  );
}
