import {
  ALL_PERMISSIONS,
  type Organization,
  type OrganizationSummary,
  type Permission,
} from '@eventra/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { accountApi } from '@/features/account/api';
import { apiClient } from '@/lib/api/api-client';
import { ApiError } from '@/lib/api/api-error';
import { useAuthStore } from '@/stores/auth-store';
import { useOrganizationStore } from '@/stores/organization-store';
import { testSession } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { orgApi } from './api';

function organization(
  permissions: Permission[],
  overrides: Partial<Organization> = {},
): Organization {
  return {
    id: 'o1',
    name: 'Midnight Sound',
    slug: 'midnight-sound',
    description: 'Late-night electronic events',
    logoUrl: null,
    coverImageUrl: null,
    contactEmail: 'hello@midnight.example',
    contactPhone: null,
    website: null,
    address: {
      line1: null,
      line2: null,
      city: 'Hyderabad',
      state: null,
      postalCode: null,
      countryCode: 'IN',
    },
    socialLinks: { instagram: null, x: null, facebook: null, linkedin: null, youtube: null },
    status: 'active',
    verification: {
      status: 'unverified',
      submittedAt: null,
      reviewedAt: null,
      rejectionReason: null,
      legalName: null,
      registrationNumber: null,
    },
    settings: {
      visibility: 'public',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      notifications: { teamChanges: true, bookingAlerts: true, weeklySummary: false },
    },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    membership: {
      membershipId: 'm1',
      role: {
        id: 'r1',
        key: permissions.length === ALL_PERMISSIONS.length ? 'owner' : 'checkin_staff',
        name: 'Role',
      },
      permissions,
      isOwner: permissions.length === ALL_PERMISSIONS.length,
    },
    ...overrides,
  };
}

const summary = (id: string, name: string): OrganizationSummary => ({
  id,
  name,
  slug: name.toLowerCase(),
  logoUrl: null,
  status: 'active',
  verificationStatus: 'unverified',
  membershipStatus: 'active',
  role: { id: 'r1', key: 'owner', name: 'Owner' },
});

beforeEach(() => {
  useAuthStore.getState().setSession(testSession());
  vi.spyOn(accountApi, 'capabilities').mockResolvedValue({
    googleEnabled: false,
    avatarUploadsEnabled: false,
  });
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: {}, meta: { requestId: 'x' } },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  useOrganizationStore.setState({ activeOrganizationId: null });
});

describe('organizer onboarding', () => {
  it('invites users without an organization to create one', async () => {
    vi.spyOn(orgApi, 'mine').mockResolvedValue([]);
    renderRoutes(routes, '/organizer');

    expect(await screen.findByText("You don't have an organization yet")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Create organization/ })).toHaveAttribute(
      'href',
      '/organizer/new',
    );
  });

  it('opens the last used organization, falling back to the first one the user belongs to', async () => {
    vi.spyOn(orgApi, 'mine').mockResolvedValue([summary('o1', 'Alpha'), summary('o2', 'Beta')]);
    vi.spyOn(orgApi, 'get').mockImplementation((id) =>
      Promise.resolve(organization(ALL_PERMISSIONS, { id, name: id === 'o2' ? 'Beta' : 'Alpha' })),
    );
    useOrganizationStore.setState({ activeOrganizationId: 'o2' });

    const { router } = renderRoutes(routes, '/organizer');
    await waitFor(() => expect(router.state.location.pathname).toBe('/organizer/o2'));
  });

  it('ignores a remembered organization the user does not belong to', async () => {
    vi.spyOn(orgApi, 'mine').mockResolvedValue([summary('o1', 'Alpha'), summary('o2', 'Beta')]);
    vi.spyOn(orgApi, 'get').mockResolvedValue(organization(ALL_PERMISSIONS));
    useOrganizationStore.setState({ activeOrganizationId: 'not-mine' });

    const { router } = renderRoutes(routes, '/organizer');
    await waitFor(() => expect(router.state.location.pathname).toBe('/organizer/o1'));
  });

  it('creates an organization with the signed-in email prefilled', async () => {
    vi.spyOn(orgApi, 'mine').mockResolvedValue([]);
    const create = vi.spyOn(orgApi, 'create').mockResolvedValue(organization(ALL_PERMISSIONS));
    vi.spyOn(orgApi, 'get').mockResolvedValue(organization(ALL_PERMISSIONS));
    const user = userEvent.setup();
    const { router } = renderRoutes(routes, '/organizer/new');

    expect(await screen.findByLabelText(/Contact email/)).toHaveValue('asha@example.com');
    await user.type(screen.getByLabelText(/Organization name/), 'Midnight Sound');
    await user.type(screen.getByLabelText('Website'), 'not a url');
    await user.click(screen.getByRole('button', { name: 'Create organization' }));
    expect(await screen.findByText(/full link/)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText('Website'));
    await user.click(screen.getByRole('button', { name: 'Create organization' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/organizer/o1'));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Midnight Sound',
        contactEmail: 'asha@example.com',
        website: null,
      }),
    );
  });
});

describe('organization pages', () => {
  it('shows only the actions the member is permitted to take', async () => {
    vi.spyOn(orgApi, 'mine').mockResolvedValue([summary('o1', 'Midnight Sound')]);
    vi.spyOn(orgApi, 'get').mockResolvedValue(
      organization(['organization.read', 'event.read', 'checkin.scan']),
    );
    renderRoutes(routes, '/organizer/o1');

    expect(await screen.findByRole('heading', { name: /Midnight Sound/ })).toBeInTheDocument();
    const main = within(screen.getByRole('main'));
    expect(main.queryByRole('link', { name: /Edit/ })).not.toBeInTheDocument();
    expect(main.queryByRole('link', { name: /Settings/ })).not.toBeInTheDocument();
    expect(main.queryByRole('link', { name: /Verification/ })).not.toBeInTheDocument();
    expect(screen.getByText('Not verified')).toBeInTheDocument();
  });

  it('shows the owner every management action', async () => {
    vi.spyOn(orgApi, 'mine').mockResolvedValue([summary('o1', 'Midnight Sound')]);
    vi.spyOn(orgApi, 'get').mockResolvedValue(organization(ALL_PERMISSIONS));
    renderRoutes(routes, '/organizer/o1');

    expect(await screen.findByText('You are the owner')).toBeInTheDocument();
    const main = within(screen.getByRole('main'));
    expect(main.getByRole('link', { name: /Edit/ })).toHaveAttribute('href', '/organizer/o1/edit');
    expect(main.getByRole('link', { name: /Settings/ })).toBeInTheDocument();
  });

  it('redirects away from pages the member may not use (UI guard only)', async () => {
    vi.spyOn(orgApi, 'mine').mockResolvedValue([summary('o1', 'Midnight Sound')]);
    vi.spyOn(orgApi, 'get').mockResolvedValue(organization(['organization.read']));
    const { router } = renderRoutes(routes, '/organizer/o1/settings');

    await waitFor(() => expect(router.state.location.pathname).toBe('/organizer/o1'));
  });

  it('shows not-found for organizations the user does not belong to', async () => {
    vi.spyOn(orgApi, 'mine').mockResolvedValue([]);
    vi.spyOn(orgApi, 'get').mockRejectedValue(
      new ApiError({
        status: 404,
        code: 'ORGANIZATION_NOT_FOUND',
        message: 'Organization not found',
      }),
    );
    renderRoutes(routes, '/organizer/someone-elses');

    expect(await screen.findByText('Organization not found')).toBeInTheDocument();
  });

  it('submits verification and shows the pending state', async () => {
    vi.spyOn(orgApi, 'mine').mockResolvedValue([summary('o1', 'Midnight Sound')]);
    vi.spyOn(orgApi, 'get').mockResolvedValue(organization(ALL_PERMISSIONS));
    const submit = vi.spyOn(orgApi, 'submitVerification').mockResolvedValue(
      organization(ALL_PERMISSIONS, {
        verification: {
          status: 'pending',
          submittedAt: '2026-02-01T10:00:00.000Z',
          reviewedAt: null,
          rejectionReason: null,
          legalName: 'Midnight Sound Pvt Ltd',
          registrationNumber: null,
        },
      }),
    );
    const user = userEvent.setup();
    renderRoutes(routes, '/organizer/o1/verification');

    await user.type(
      await screen.findByLabelText(/Registered legal name/),
      'Midnight Sound Pvt Ltd',
    );
    await user.click(screen.getByRole('button', { name: 'Submit for review' }));

    expect(await screen.findByText('Verification pending')).toBeInTheDocument();
    expect(submit).toHaveBeenCalledWith('o1', {
      legalName: 'Midnight Sound Pvt Ltd',
      registrationNumber: null,
      note: null,
    });
    expect(screen.queryByRole('button', { name: 'Submit for review' })).not.toBeInTheDocument();
  });

  it('shows the rejection reason and allows resubmission', async () => {
    vi.spyOn(orgApi, 'mine').mockResolvedValue([summary('o1', 'Midnight Sound')]);
    vi.spyOn(orgApi, 'get').mockResolvedValue(
      organization(ALL_PERMISSIONS, {
        verification: {
          status: 'rejected',
          submittedAt: null,
          reviewedAt: null,
          rejectionReason: 'Registration number does not match',
          legalName: 'X',
          registrationNumber: null,
        },
      }),
    );
    renderRoutes(routes, '/organizer/o1/verification');

    expect(await screen.findByText(/Registration number does not match/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit for review' })).toBeInTheDocument();
  });
});
