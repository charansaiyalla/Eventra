import { Menu, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';

import { Logo } from '@/components/common/Logo';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { useDocumentTitle } from '@/hooks/use-route-meta';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui-store';

import type { NavSection } from './nav';

interface AppShellProps {
  /** Shown under the logo, e.g. "Organizer". */
  area: string;
  sections: NavSection[];
  /** Right side of the top bar (account menu, organization switcher, ...). */
  headerActions?: ReactNode;
  /** Extra content at the top of the sidebar (e.g. organization switcher). */
  sidebarTop?: ReactNode;
}

function SidebarNav({
  sections,
  collapsed = false,
  onNavigate,
}: {
  sections: NavSection[];
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <nav aria-label="Main" className="grid gap-6">
      {sections.map((section, index) => (
        <div key={section.title ?? index} className="grid gap-1">
          {section.title && !collapsed && <p className="eyebrow px-3 pb-1">{section.title}</p>}
          {section.items.map(({ label, to, icon: Icon, end }) => {
            const link = (
              <NavLink
                key={to}
                to={to}
                end={end}
                onClick={onNavigate}
                aria-label={collapsed ? label : undefined}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 rounded-control px-3 py-2 text-sm text-muted transition-colors hover:bg-white/5 hover:text-foreground',
                    isActive && 'bg-white/6 text-foreground',
                    collapsed && 'justify-center px-0',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={cn('size-4.5 shrink-0', isActive && 'text-accent')}
                      aria-hidden
                    />
                    {!collapsed && <span className="truncate">{label}</span>}
                  </>
                )}
              </NavLink>
            );
            return collapsed ? (
              <Tooltip key={to} content={label} side="right">
                {link}
              </Tooltip>
            ) : (
              link
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/**
 * Shared frame for the customer, organizer and admin areas: collapsible
 * sidebar on desktop, a slide-in navigation sheet on mobile, sticky top bar.
 */
export function AppShell({ area, sections, headerActions, sidebarTop }: AppShellProps) {
  // Account, organizer and admin areas are private: never indexed.
  useDocumentTitle({ noindex: true });
  const { pathname } = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const collapsed = useUiStore((state) => state.sidebarCollapsed);
  const toggleSidebar = useUiStore((state) => state.toggleSidebar);

  return (
    <div className="flex min-h-dvh bg-background">
      <a
        href="#main"
        className="sr-only z-50 rounded-control bg-accent px-3 py-2 text-accent-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to content
      </a>
      {/* Desktop sidebar */}
      <aside
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-surface/60 transition-[width] duration-200 lg:flex',
          collapsed ? 'w-18' : 'w-64',
        )}
      >
        <div className={cn('flex h-16 items-center px-5', collapsed && 'justify-center px-0')}>
          {collapsed ? (
            <Logo className="[&>span:last-child]:sr-only" />
          ) : (
            <div className="grid">
              <Logo />
              <span className="eyebrow mt-0.5 pl-10.5 text-[10px]">{area}</span>
            </div>
          )}
        </div>
        <div className={cn('flex-1 overflow-y-auto px-3 py-4', collapsed && 'px-2')}>
          {sidebarTop && !collapsed && <div className="mb-6">{sidebarTop}</div>}
          <SidebarNav sections={sections} collapsed={collapsed} />
        </div>
        <div className={cn('border-t border-border p-3', collapsed && 'flex justify-center')}>
          <Button
            variant="ghost"
            size={collapsed ? 'icon' : 'sm'}
            onClick={toggleSidebar}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={cn(!collapsed && 'w-full justify-start')}
          >
            {collapsed ? <PanelLeftOpen aria-hidden /> : <PanelLeftClose aria-hidden />}
            {!collapsed && 'Collapse'}
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-border bg-background/80 px-4 backdrop-blur-md sm:px-6">
          {/* Mobile navigation */}
          <DialogPrimitive.Root open={mobileOpen} onOpenChange={setMobileOpen}>
            <DialogPrimitive.Trigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="lg:hidden"
                aria-label="Open navigation"
              >
                <Menu aria-hidden />
              </Button>
            </DialogPrimitive.Trigger>
            <DialogPrimitive.Portal>
              <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/70 data-[state=open]:animate-fade-in lg:hidden" />
              <DialogPrimitive.Content className="fixed inset-y-0 left-0 z-50 flex w-[min(20rem,85vw)] flex-col border-r border-border bg-surface p-4 shadow-overlay data-[state=open]:animate-slide-in-left lg:hidden">
                <div className="mb-6 flex items-center justify-between">
                  <Logo />
                  <DialogPrimitive.Close asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="Close navigation">
                      <X aria-hidden />
                    </Button>
                  </DialogPrimitive.Close>
                </div>
                <DialogPrimitive.Title className="sr-only">{area} navigation</DialogPrimitive.Title>
                <DialogPrimitive.Description className="sr-only">
                  Links to the main sections of the {area.toLowerCase()} area
                </DialogPrimitive.Description>
                {sidebarTop && <div className="mb-6">{sidebarTop}</div>}
                <div className="overflow-y-auto">
                  <SidebarNav sections={sections} onNavigate={() => setMobileOpen(false)} />
                </div>
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          </DialogPrimitive.Root>

          <span className="font-heading text-sm font-medium text-muted lg:hidden">{area}</span>
          <div className="ml-auto flex items-center gap-2">{headerActions}</div>
        </header>

        <main id="main" className="flex-1">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={pathname}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            >
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}
