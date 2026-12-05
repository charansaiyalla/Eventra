import { LayoutDashboard } from 'lucide-react';

import { AppShell } from './AppShell';
import type { NavSection } from './nav';

/*
 * Area layouts. Navigation entries for features built in later modules are
 * listed only once their routes exist; these are frames, not dashboards.
 */

const customerNav: NavSection[] = [
  {
    items: [{ label: 'Overview', to: '/account', icon: LayoutDashboard, end: true }],
  },
];

const organizerNav: NavSection[] = [
  {
    items: [{ label: 'Dashboard', to: '/organizer', icon: LayoutDashboard, end: true }],
  },
];

const adminNav: NavSection[] = [
  {
    items: [{ label: 'Overview', to: '/admin', icon: LayoutDashboard, end: true }],
  },
];

export function CustomerLayout() {
  return <AppShell area="My account" sections={customerNav} />;
}

export function OrganizerLayout() {
  return <AppShell area="Organizer" sections={organizerNav} />;
}

export function AdminLayout() {
  return <AppShell area="Super Admin" sections={adminNav} />;
}
