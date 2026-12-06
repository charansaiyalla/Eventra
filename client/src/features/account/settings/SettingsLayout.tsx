import { NavLink, Outlet } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { cn } from '@/lib/utils';

const sections = [
  { to: 'personal', label: 'Personal' },
  { to: 'security', label: 'Security' },
  { to: 'sessions', label: 'Sessions' },
  { to: 'notifications', label: 'Notifications' },
  { to: 'account', label: 'Account' },
];

/** Settings frame: tab-style navigation between settings sections (real routes, linkable). */
export function SettingsLayout() {
  return (
    <PageContainer className="max-w-3xl">
      <PageHeader eyebrow="My account" title="Settings" />
      <nav
        aria-label="Settings sections"
        className="mb-8 flex gap-1 overflow-x-auto border-b border-border"
      >
        {sections.map(({ to, label }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              cn(
                '-mb-px whitespace-nowrap border-b-2 border-transparent px-3 pb-3 pt-1 text-sm font-medium text-muted transition-colors hover:text-foreground',
                isActive && 'border-accent text-foreground',
              )
            }
          >
            {label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </PageContainer>
  );
}
