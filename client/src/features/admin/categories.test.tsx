import type { Category, EventLocationInput } from '@eventra/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { accountApi } from '@/features/account/api';
import { categoriesApi } from '@/features/catalog/api';
import { LocationFields } from '@/features/locations/LocationFields';
import { cleanLocation, emptyLocation } from '@/features/locations/location-utils';
import { apiClient } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { testSession, testUser } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

const category = (overrides: Partial<Category>): Category => ({
  id: 'c1',
  name: 'Music',
  slug: 'music',
  description: null,
  icon: 'music',
  imageUrl: null,
  parentId: null,
  isActive: true,
  isFeatured: false,
  displayOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

beforeEach(() => {
  useAuthStore
    .getState()
    .setSession({ ...testSession(), user: testUser({ platformRole: 'super_admin' }) });
  vi.spyOn(accountApi, 'capabilities').mockResolvedValue({
    googleEnabled: false,
    avatarUploadsEnabled: false,
  });
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
});
afterEach(() => vi.restoreAllMocks());

describe('admin categories', () => {
  it('lists categories as a tree with status', async () => {
    vi.spyOn(categoriesApi, 'listAll').mockResolvedValue([
      category({}),
      category({ id: 'c2', name: 'Concerts', slug: 'concerts', parentId: 'c1', isActive: false }),
    ]);
    renderRoutes(routes, '/admin/categories');

    expect(await screen.findByText('Concerts')).toBeInTheDocument();
    const rows = screen.getAllByRole('row');
    expect(within(rows[1]!).getByText('Music')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Inactive')).toBeInTheDocument();
  });

  it('creates a category and toggles activation', async () => {
    vi.spyOn(categoriesApi, 'listAll').mockResolvedValue([category({})]);
    const create = vi
      .spyOn(categoriesApi, 'create')
      .mockResolvedValue(category({ id: 'c3', name: 'Comedy' }));
    const setActive = vi
      .spyOn(categoriesApi, 'setActive')
      .mockResolvedValue(category({ isActive: false }));
    renderRoutes(routes, '/admin/categories');

    await userEvent.click(await screen.findByRole('switch', { name: 'Music active' }));
    await waitFor(() => expect(setActive).toHaveBeenCalledWith('c1', false));

    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Name/), 'Comedy');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create category' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        name: 'Comedy',
        description: null,
        icon: null,
        parentId: null,
        isFeatured: false,
      }),
    );
  });

  it('is not reachable for regular users', async () => {
    useAuthStore.getState().setSession(testSession());
    const list = vi.spyOn(categoriesApi, 'listAll');
    renderRoutes(routes, '/admin/categories');
    await waitFor(() => expect(screen.queryByText('Event categories')).not.toBeInTheDocument());
    expect(list).not.toHaveBeenCalled();
  });
});

describe('location fields', () => {
  function Harness({ onValue }: { onValue: (v: EventLocationInput) => void }) {
    const [value, setValue] = useState(emptyLocation());
    return (
      <LocationFields
        value={value}
        onChange={(next) => {
          setValue(next);
          onValue(next);
        }}
      />
    );
  }

  it('edits a physical address and hides it for online events', async () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    await userEvent.type(screen.getByLabelText(/City/), 'Pune');
    await userEvent.type(screen.getByLabelText('PIN code'), '411001');
    expect(cleanLocation(onValue.mock.lastCall![0] as EventLocationInput)).toMatchObject({
      type: 'offline',
      city: 'Pune',
      postalCode: '411001',
      countryCode: 'IN',
      coordinates: null,
    });

    await userEvent.click(screen.getByRole('radio', { name: /Online/ }));
    expect(screen.queryByLabelText(/City/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Online platform')).toBeInTheDocument();
  });
});
