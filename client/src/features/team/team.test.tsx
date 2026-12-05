import {
  ALL_PERMISSIONS,
  PERMISSION_GROUPS,
  PERMISSIONS,
  type Permission,
  type RoleSummary,
  type TeamMember,
} from '@eventra/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { accountApi } from '@/features/account/api';
import { orgApi } from '@/features/organizations/api';
import { apiClient } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { testOrganization, testSession } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { teamApi } from './api';

const member = (overrides: Partial<TeamMember> = {}): TeamMember => ({
  membershipId: 'm2',
  user: { id: 'u2', name: 'Ravi Kumar', email: 'ravi@example.com', avatarUrl: null },
  role: { id: 'r-event', key: 'event_manager', name: 'Event Manager' },
  status: 'active',
  isOwner: false,
  isSelf: false,
  joinedAt: '2026-02-01T00:00:00.000Z',
  suspendedAt: null,
  manageable: true,
  ...overrides,
});

const role = (overrides: Partial<RoleSummary>): RoleSummary => ({
  id: 'r-x',
  key: null,
  name: 'Role',
  description: null,
  isSystem: false,
  permissions: ['event.read'],
  memberCount: 0,
  assignable: true,
  editable: true,
  ...overrides,
});

const catalog = {
  permissions: Object.entries(PERMISSIONS).map(([key, description]) => ({
    key: key as Permission,
    description,
  })),
  groups: PERMISSION_GROUPS,
  systemRoles: [],
};

function mockOrg(permissions: Permission[]) {
  vi.spyOn(orgApi, 'mine').mockResolvedValue([]);
  vi.spyOn(orgApi, 'get').mockResolvedValue(testOrganization(permissions));
}

beforeEach(() => {
  useAuthStore.getState().setSession(testSession());
  vi.spyOn(accountApi, 'capabilities').mockResolvedValue({
    googleEnabled: false,
    avatarUploadsEnabled: false,
  });
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
  vi.spyOn(teamApi, 'invitations').mockResolvedValue([]);
  vi.spyOn(teamApi, 'roles').mockResolvedValue([
    role({ id: 'r-admin', key: 'admin', name: 'Admin', isSystem: true, editable: false }),
    role({
      id: 'r-event',
      key: 'event_manager',
      name: 'Event Manager',
      isSystem: true,
      editable: false,
    }),
  ]);
});
afterEach(() => vi.restoreAllMocks());

describe('team page', () => {
  it('lists members and offers management actions to admins', async () => {
    mockOrg(ALL_PERMISSIONS);
    vi.spyOn(teamApi, 'members').mockResolvedValue([
      member({
        membershipId: 'm1',
        isSelf: true,
        isOwner: true,
        manageable: false,
        user: { id: 'u1', name: 'Asha Verma', email: 'asha@example.com', avatarUrl: null },
      }),
      member(),
    ]);
    renderRoutes(routes, '/organizer/o1/team');

    expect(await screen.findByText('Ravi Kumar')).toBeInTheDocument();
    expect(screen.getByText('(you)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Invite member' })).toBeInTheDocument();
    // Owner (self) row has no actions; Ravi's does.
    expect(
      screen.queryByRole('button', { name: 'Actions for Asha Verma' }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Ravi Kumar' }));
    expect(await screen.findByRole('menuitem', { name: /Change role/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Remove from organization/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Make owner/ })).toBeInTheDocument();
  });

  it('hides invite and member actions from read-only members', async () => {
    mockOrg(['organization.read', 'team.read']);
    vi.spyOn(teamApi, 'members').mockResolvedValue([member({ manageable: false })]);
    renderRoutes(routes, '/organizer/o1/team');

    expect(await screen.findByText('Ravi Kumar')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Invite member' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Actions for/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leave organization' })).toBeInTheDocument();
  });

  it('explains when the member cannot view the team at all', async () => {
    mockOrg(['checkin.scan']);
    renderRoutes(routes, '/organizer/o1/team');
    expect(await screen.findByText("You can't view the team")).toBeInTheDocument();
  });

  it('sends an invitation with an assignable role', async () => {
    mockOrg(ALL_PERMISSIONS);
    vi.spyOn(teamApi, 'members').mockResolvedValue([member()]);
    const invite = vi.spyOn(teamApi, 'invite').mockResolvedValue({
      id: 'i1',
      email: 'new@example.com',
      role: { id: 'r-event', name: 'Event Manager' },
      status: 'pending',
      invitedBy: null,
      expiresAt: '2026-12-31T00:00:00.000Z',
      lastSentAt: '2026-12-01T00:00:00.000Z',
      sendCount: 1,
      createdAt: '2026-12-01T00:00:00.000Z',
    });
    renderRoutes(routes, '/organizer/o1/team');

    await userEvent.click(await screen.findByRole('button', { name: 'Invite member' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Email'), 'new@example.com');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Role' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Event Manager' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send invitation' }));

    await waitFor(() =>
      expect(invite).toHaveBeenCalledWith('o1', { email: 'new@example.com', roleId: 'r-event' }),
    );
  });
});

describe('roles page', () => {
  it('disables permissions the editor does not hold when creating a role', async () => {
    const held: Permission[] = ['team.read', 'role.manage', 'event.read', 'event.update'];
    mockOrg(held);
    vi.spyOn(teamApi, 'catalog').mockResolvedValue(catalog);
    const create = vi.spyOn(teamApi, 'createRole').mockResolvedValue(role({ name: 'Editors' }));
    renderRoutes(routes, '/organizer/o1/team/roles');

    await userEvent.click(await screen.findByRole('button', { name: 'New role' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('checkbox', { name: /refund\.manage/ })).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Editors');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /event\.update/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create role' }));

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith('o1', {
        name: 'Editors',
        description: null,
        permissions: ['event.update'],
      }),
    );
  });
});

describe('invitation acceptance', () => {
  it('asks signed-out visitors to sign in and keeps the token for the return trip', async () => {
    useAuthStore.getState().clear();
    window.history.replaceState(null, '', `/invitations/accept#token=${'a'.repeat(43)}`);
    vi.spyOn(teamApi, 'previewInvitation').mockResolvedValue({
      organization: { name: 'Midnight Sound', logoUrl: null },
      role: { name: 'Event Manager' },
      inviterName: 'Asha',
      emailHint: 'ra***@example.com',
      status: 'pending',
      expiresAt: '2099-01-01T00:00:00.000Z',
    });
    renderRoutes(routes, '/invitations/accept');

    expect(await screen.findByRole('heading', { name: 'Midnight Sound' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in to accept' })).toHaveAttribute(
      'href',
      '/login?next=%2Finvitations%2Faccept',
    );
    expect(sessionStorage.getItem('eventra.pendingInvitation')).toBe('a'.repeat(43));
    sessionStorage.clear();
  });

  it('accepts as the signed-in user and opens the organization', async () => {
    sessionStorage.setItem('eventra.pendingInvitation', 'b'.repeat(43));
    vi.spyOn(teamApi, 'previewInvitation').mockResolvedValue({
      organization: { name: 'Midnight Sound', logoUrl: null },
      role: { name: 'Admin' },
      inviterName: null,
      emailHint: 'as***@example.com',
      status: 'pending',
      expiresAt: '2099-01-01T00:00:00.000Z',
    });
    const accept = vi
      .spyOn(teamApi, 'acceptInvitation')
      .mockResolvedValue({ organizationId: 'o1' });
    mockOrg(ALL_PERMISSIONS);
    const { router } = renderRoutes(routes, '/invitations/accept');

    await userEvent.click(await screen.findByRole('button', { name: /Accept invitation/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/organizer/o1'));
    expect(accept).toHaveBeenCalledWith('b'.repeat(43));
    expect(sessionStorage.getItem('eventra.pendingInvitation')).toBeNull();
  });
});
