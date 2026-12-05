import { ShieldCheck, Ticket } from 'lucide-react';

import { AreaHomePage } from './AreaHomePage';

export function CustomerHomePage() {
  return (
    <AreaHomePage
      eyebrow="My account"
      title="Welcome back"
      description="Your upcoming events and tickets will live here."
      icon={Ticket}
      emptyTitle="No tickets yet"
      emptyDescription="When you book an event, your tickets will appear here."
    />
  );
}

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
