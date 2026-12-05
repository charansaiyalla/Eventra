import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LayoutDashboard, Users } from 'lucide-react';
import { describe, expect, it } from 'vitest';

import { renderRoutes } from '@/test/render';

import { AppShell } from './AppShell';

const sections = [
  {
    items: [
      { label: 'Dashboard', to: '/org', icon: LayoutDashboard, end: true },
      { label: 'Team', to: '/org/team', icon: Users },
    ],
  },
];

function renderShell(path = '/org') {
  return renderRoutes(
    [
      {
        path: '/org',
        element: <AppShell area="Organizer" sections={sections} />,
        children: [
          { index: true, element: <h1>Dashboard page</h1> },
          { path: 'team', element: <h1>Team page</h1> },
        ],
      },
    ],
    path,
  );
}

describe('AppShell', () => {
  it('highlights the active section in the desktop sidebar', async () => {
    renderShell('/org/team');

    expect(await screen.findByRole('heading', { name: 'Team page' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Team' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('opens the mobile navigation sheet and closes it after navigating', async () => {
    const user = userEvent.setup();
    renderShell();

    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    const sheet = screen.getByRole('dialog', { name: 'Organizer navigation' });

    await user.click(within(sheet).getByRole('link', { name: 'Team' }));

    expect(await screen.findByRole('heading', { name: 'Team page' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('collapses the sidebar to icons and remembers the preference', async () => {
    const user = userEvent.setup();
    renderShell();

    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }));

    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Team' })).toBeInTheDocument(); // aria-label keeps it named
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
    expect(localStorage.getItem('eventra-ui')).toContain('"sidebarCollapsed":true');

    await user.click(screen.getByRole('button', { name: 'Expand sidebar' }));
  });
});
