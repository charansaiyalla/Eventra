import {
  Bell,
  CreditCard,
  ScrollText,
  Star,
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
  Sparkles,
  LifeBuoy,
  Ticket,
  TicketPercent,
  User,
  Users,
  UsersRound,
} from 'lucide-react';

import type { Permission } from '@eventra/shared';

import { usePlatformStatus } from '@/features/admin/api';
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
      { label: 'Help', to: '/help', icon: LifeBuoy },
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
    title: 'Platform',
    items: [
      { label: 'Overview', to: '/admin', icon: LayoutDashboard, end: true },
      { label: 'Users', to: '/admin/users', icon: Users },
      { label: 'Organizations', to: '/admin/organizations', icon: Building2 },
      { label: 'Event moderation', to: '/admin/moderation', icon: ShieldCheck },
      { label: 'Reviews', to: '/admin/reviews', icon: Star },
      { label: 'Categories', to: '/admin/categories', icon: Shapes },
    ],
  },
  {
    title: 'Operations',
    items: [
      { label: 'Oversight', to: '/admin/oversight', icon: ReceiptText },
      { label: 'Plans', to: '/admin/plans', icon: CreditCard },
      { label: 'Settings', to: '/admin/settings', icon: Settings },
      { label: 'AI usage', to: '/admin/ai-usage', icon: Sparkles },
      { label: 'Audit log', to: '/admin/audit-log', icon: ScrollText },
    ],
  },
];

/** Compact maintenance notice for the app areas (the public site shows a full banner). */
function MaintenanceIndicator() {
  const { data } = usePlatformStatus();
  if (!data?.maintenanceMode) return null;
  return (
    <span
      role="status"
      title={data.maintenanceMessage ?? undefined}
      className="rounded-full bg-warning/15 px-2.5 py-1 text-xs font-medium text-warning"
    >
      Maintenance: changes paused
    </span>
  );
}

function HeaderActions() {
  return (
    <>
      <MaintenanceIndicator />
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

/**
 * The admin area is visually distinct (violet accent + a persistent banner)
 * so staff always know they are acting with platform-wide powers.
 */
export function AdminLayout() {
  return (
    <div className="admin-theme contents">
      <AppShell
        area="Super Admin"
        sections={adminNav}
        headerActions={<HeaderActions />}
        sidebarTop={
          <p className="rounded-control border border-accent/40 bg-accent/10 px-3 py-2 text-xs font-medium text-accent">
            Platform controls · actions are audited
          </p>
        }
      />
    </div>
  );
}
