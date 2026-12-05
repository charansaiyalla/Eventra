import { LayoutDashboard, Settings, User } from 'lucide-react';

import { UserMenu } from '@/features/auth/components/UserMenu';

import { AppShell } from './AppShell';
import type { NavSection } from './nav';

/*
 * Area layouts. Navigation entries for features built in later modules are
 * listed only once their routes exist; these are frames, not dashboards.
 */

const customerNav: NavSection[] = [
  {
    items: [
      { label: 'Overview', to: '/account', icon: LayoutDashboard, end: true },
      { label: 'Profile', to: '/account/profile', icon: User },
      { label: 'Settings', to: '/account/settings', icon: Settings },
    ],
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
  return <AppShell area="My account" sections={customerNav} headerActions={<UserMenu />} />;
}

export function OrganizerLayout() {
  return <AppShell area="Organizer" sections={organizerNav} headerActions={<UserMenu />} />;
}

export function AdminLayout() {
  return <AppShell area="Super Admin" sections={adminNav} headerActions={<UserMenu />} />;
}
