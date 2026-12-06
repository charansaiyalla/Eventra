import { APP_NAME } from '@eventra/shared';
import { Menu } from 'lucide-react';
import { Link, NavLink, Outlet } from 'react-router';

import { Logo } from '@/components/common/Logo';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { MaintenanceBanner } from '@/features/admin/MaintenanceBanner';
import { UserMenu } from '@/features/auth/components/UserMenu';
import { NotificationBell } from '@/features/engagement/NotificationBell';
import { ApiStatusIndicator } from '@/features/system/ApiStatusIndicator';
import { useDocumentTitle } from '@/hooks/use-route-meta';
import { cn } from '@/lib/utils';

const links = [
  { to: '/', label: 'Home', end: true },
  { to: '/events', label: 'Explore events' },
  { to: '/categories', label: 'Categories' },
  { to: '/cities', label: 'Cities' },
  { to: '/organizer', label: 'For organizers' },
];

/** Marketing / discovery pages: transparent header, editorial footer. */
export function PublicLayout() {
  useDocumentTitle();

  return (
    <div className="flex min-h-dvh flex-col">
      <MaintenanceBanner />
      <a
        href="#main"
        className="sr-only z-50 rounded-control bg-accent px-3 py-2 text-accent-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-border bg-background/75 backdrop-blur-md">
        <div className="container-page flex h-16 items-center gap-6">
          <Logo />
          <nav aria-label="Primary" className="hidden items-center gap-1 lg:flex">
            {links.map(({ to, label, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  cn(
                    'rounded-control px-3 py-2 text-sm text-muted transition-colors hover:text-foreground',
                    isActive && 'text-foreground',
                  )
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <NotificationBell />
            <UserMenu />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
                  <Menu aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {links.map(({ to, label }) => (
                  <DropdownMenuItem key={to} asChild>
                    <Link to={to}>{label}</Link>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>

      <main id="main" className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t border-border">
        <div className="container-page grid gap-10 py-12 md:grid-cols-[1.5fr_1fr_1fr]">
          <div className="grid content-start gap-3">
            <Logo />
            <p className="max-w-sm text-sm text-muted">
              Live experiences, ticketed. Discover events across India and book in seconds.
            </p>
          </div>
          <nav aria-label="Discover" className="grid content-start gap-2 text-sm">
            <p className="eyebrow mb-1">Discover</p>
            <Link className="text-muted hover:text-foreground" to="/events">
              Explore events
            </Link>
            <Link className="text-muted hover:text-foreground" to="/categories">
              Categories
            </Link>
            <Link className="text-muted hover:text-foreground" to="/cities">
              Cities
            </Link>
          </nav>
          <nav aria-label="Eventra" className="grid content-start gap-2 text-sm">
            <p className="eyebrow mb-1">Eventra</p>
            <Link className="text-muted hover:text-foreground" to="/organizer">
              Host an event
            </Link>
            <Link className="text-muted hover:text-foreground" to="/help">
              Help
            </Link>
            <Link className="text-muted hover:text-foreground" to="/account">
              My account
            </Link>
          </nav>
        </div>
        <div className="container-page flex flex-col gap-4 border-t border-border py-6 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {new Date().getFullYear()} {APP_NAME}. Live experiences, ticketed.
          </p>
          <ApiStatusIndicator />
        </div>
      </footer>
    </div>
  );
}
