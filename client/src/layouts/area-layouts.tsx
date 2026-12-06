import {
  Building2,
  CalendarDays,
  Heart,
  LayoutDashboard,
  MapPinned,
  ReceiptText,
  Plus,
  QrCode,
  Settings,
  Shapes,
  ShieldCheck,
  Ticket,
  TicketPercent,
  User,
  Users,
} from 'lucide-react';

import { UserMenu } from '@/features/auth/components/UserMenu';
import { OrganizationSwitcher } from '@/features/organizations/components/OrganizationSwitcher';
import { useOrganizationStore } from '@/stores/organization-store';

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
      { label: 'My tickets', to: '/account/tickets', icon: QrCode },
      { label: 'Bookings', to: '/account/bookings', icon: Ticket },
      { label: 'Wishlist', to: '/account/wishlist', icon: Heart },
      { label: 'Profile', to: '/account/profile', icon: User },
      { label: 'Settings', to: '/account/settings', icon: Settings },
    ],
  },
];

/** Organizer navigation follows the active organization (from the URL or the switcher). */
function organizerNav(organizationId: string | null): NavSection[] {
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
  return [
    {
      title: 'Organization',
      items: [
        { label: 'Overview', to: base, icon: Building2, end: true },
        { label: 'Events', to: `${base}/events`, icon: CalendarDays },
        { label: 'Venues', to: `${base}/venues`, icon: MapPinned },
        { label: 'Coupons', to: `${base}/coupons`, icon: TicketPercent },
        { label: 'Refunds', to: `${base}/refunds`, icon: ReceiptText },
        { label: 'Team', to: `${base}/team`, icon: Users },
        { label: 'Settings', to: `${base}/settings`, icon: Settings },
        { label: 'Verification', to: `${base}/verification`, icon: ShieldCheck },
      ],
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

export function CustomerLayout() {
  return <AppShell area="My account" sections={customerNav} headerActions={<UserMenu />} />;
}

export function OrganizerLayout() {
  const activeOrganizationId = useOrganizationStore((state) => state.activeOrganizationId);
  return (
    <AppShell
      area="Organizer"
      sections={organizerNav(activeOrganizationId)}
      sidebarTop={<OrganizationSwitcher />}
      headerActions={<UserMenu />}
    />
  );
}

export function AdminLayout() {
  return <AppShell area="Super Admin" sections={adminNav} headerActions={<UserMenu />} />;
}
