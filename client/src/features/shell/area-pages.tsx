import { CalendarRange, ShieldCheck, Ticket } from 'lucide-react';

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

export function OrganizerHomePage() {
  return (
    <AreaHomePage
      eyebrow="Organizer"
      title="Organizer dashboard"
      description="Manage your organization, team and events."
      icon={CalendarRange}
      emptyTitle="Nothing scheduled"
      emptyDescription="Event management arrives in an upcoming release."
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
