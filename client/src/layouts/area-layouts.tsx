import {
  Bell,
  Building2,
  ChartColumn,
  FileSpreadsheet,
  Megaphone,
  CalendarDays,
  Heart,
  IndianRupee,
  LayoutDashboard,
  MapPinned,
  ReceiptText,
  Plus,
  QrCode,
  ScanLine,
  Settings,
  Shapes,
  ShieldCheck,
  Ticket,
  TicketPercent,
  User,
  Users,
  UsersRound,
} from 'lucide-react';

import type { Permission } from '@eventra/shared';

import { UserMenu } from '@/features/auth/components/UserMenu';
import { NotificationBell } from '@/features/engagement/NotificationBell';
import { useOrganization } from '@/features/organizations/api';
import { OrganizationSwitcher } from '@/features/organizations/components/OrganizationSwitcher';
import { useOrganizationStore } from '@/stores/organization-store';

import { AppShell } from './AppShell';
import type { NavItem, NavSection } from './nav';

/*
 * Area layouts. Navigation entries for features built in later modules are
 * listed only once their routes exist; these are frames, not dashboards.
 */

const customerNav: NavSection[] = [
  {
    items: [
      { label: 'Overview', to: '/account', icon: LayoutDashboard, end: true },
      { label: 'My tickets', to: '/account/tickets', icon: QrCode },
      { label: 'Bookings', to: '/account/bookings', icon: Ticket },
      { label: 'Wishlist', to: '/account/wishlist', icon: Heart },
      { label: 'Notifications', to: '/account/notifications', icon: Bell },
      { label: 'Profile', to: '/account/profile', icon: User },
      { label: 'Settings', to: '/account/settings', icon: Settings },
    ],
  },
];

/**
 * Organizer Studio navigation follows the active organization (from the URL or
 * the switcher). Items are shown by granular permission, never by role name;
 * the API enforces the same permissions regardless.
 */
function organizerNav(
  organizationId: string | null,
  permissions: readonly Permission[] | undefined,
): NavSection[] {
  if (!organizationId) {
    return [
      {
        items: [
          { label: 'Overview', to: '/organizer', icon: LayoutDashboard, end: true },
          { label: 'New organization', to: '/organizer/new', icon: Plus },
        ],
      },
    ];
  }
  const base = `/organizer/${organizationId}`;
  const has = (p: Permission) => permissions?.includes(p) ?? false;
  const pick = (items: (NavItem | false)[]) => items.filter((i): i is NavItem => i !== false);
  return [
    {
      title: 'Studio',
      items: pick([
        { label: 'Dashboard', to: `${base}/dashboard`, icon: LayoutDashboard },
        has('event.read') && { label: 'Events', to: `${base}/events`, icon: CalendarDays },
        has('booking.read') && { label: 'Bookings', to: `${base}/bookings`, icon: Ticket },
        has('checkin.read') && { label: 'Attendees', to: `${base}/attendees`, icon: Users },
        has('checkin.read') && { label: 'Check-in', to: `${base}/check-in`, icon: ScanLine },
        has('finance.read') && { label: 'Finance', to: `${base}/finance`, icon: IndianRupee },
        has('analytics.read') && { label: 'Analytics', to: `${base}/analytics`, icon: ChartColumn },
        has('marketing.manage') && { label: 'Marketing', to: `${base}/marketing`, icon: Megaphone },
        has('team.read') && { label: 'Team', to: `${base}/team`, icon: UsersRound },
        { label: 'Reports', to: `${base}/reports`, icon: FileSpreadsheet },
        { label: 'Settings', to: `${base}/settings`, icon: Settings },
      ]),
    },
    {
      title: 'Organization',
      items: pick([
        { label: 'Profile', to: base, icon: Building2, end: true },
        has('event.read') && { label: 'Venues', to: `${base}/venues`, icon: MapPinned },
        has('booking.read') && { label: 'Coupons', to: `${base}/coupons`, icon: TicketPercent },
        has('finance.read') && { label: 'Refunds', to: `${base}/refunds`, icon: ReceiptText },
        { label: 'Verification', to: `${base}/verification`, icon: ShieldCheck },
      ]),
    },
  ];
}

const adminNav: NavSection[] = [
  {
    items: [
      { label: 'Overview', to: '/admin', icon: LayoutDashboard, end: true },
      { label: 'Categories', to: '/admin/categories', icon: Shapes },
    ],
  },
];

function HeaderActions() {
  return (
    <>
      <NotificationBell />
      <UserMenu />
    </>
  );
}

export function CustomerLayout() {
  return <AppShell area="My account" sections={customerNav} headerActions={<HeaderActions />} />;
}

export function OrganizerLayout() {
  const activeOrganizationId = useOrganizationStore((state) => state.activeOrganizationId);
  const organization = useOrganization(activeOrganizationId ?? undefined);
  return (
    <AppShell
      area="Organizer"
      sections={organizerNav(activeOrganizationId, organization.data?.membership.permissions)}
      sidebarTop={<OrganizationSwitcher />}
      headerActions={<HeaderActions />}
    />
  );
}

export function AdminLayout() {
  return <AppShell area="Super Admin" sections={adminNav} headerActions={<HeaderActions />} />;
}
