import { ALL_PERMISSIONS, type OrganizerEvent, type Venue } from '@eventra/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { accountApi } from '@/features/account/api';
import { eventsApi } from '@/features/events/api';
import { EventMediaManager } from '@/features/events/components/EventMediaManager';
import { orgApi } from '@/features/organizations/api';
import { apiClient } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { testEvent, testOrganization, testSession } from '@/test/fixtures';
import { renderRoutes, renderWithProviders } from '@/test/render';
import type * as MediaUpload from '@/lib/media-upload';

import { venuesApi } from './api';
import { VenuePicker } from './VenuePicker';

vi.mock('@/lib/media-upload', async (importOriginal) => ({
  ...(await importOriginal<typeof MediaUpload>()),
  uploadSignedImage: vi.fn((_signature: unknown, _file: File, onProgress?: (p: number) => void) => {
    onProgress?.(100);
    return Promise.resolve({ publicId: 'eventra/events/e1/abc', version: 1 });
  }),
}));

const venue = (overrides: Partial<Venue> = {}): Venue => ({
  id: 'v1',
  organizationId: 'o1',
  name: 'Shilpakala Vedika',
  description: null,
  location: {
    type: 'offline',
    venueId: null,
    venueName: null,
    addressLine: 'HITEC City',
    area: null,
    city: 'Hyderabad',
    cityKey: 'hyderabad',
    stateCode: 'TG',
    state: 'Telangana',
    countryCode: 'IN',
    postalCode: '500081',
    formattedAddress: 'HITEC City, Hyderabad, Telangana 500081, India',
    coordinates: null,
    onlinePlatform: null,
  },
  capacity: 1800,
  facilities: ['parking'],
  contact: { name: null, email: null, phone: null },
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

beforeEach(() => {
  useAuthStore.getState().setSession(testSession());
  vi.spyOn(accountApi, 'capabilities').mockResolvedValue({
    googleEnabled: false,
    avatarUploadsEnabled: true,
  });
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
  vi.spyOn(orgApi, 'mine').mockResolvedValue([]);
  vi.spyOn(orgApi, 'get').mockResolvedValue(testOrganization(ALL_PERMISSIONS));
});
afterEach(() => vi.restoreAllMocks());

describe('event media manager', () => {
  it('uploads a cover through a signed upload, then attaches it via the API', async () => {
    vi.spyOn(eventsApi, 'mediaSignature').mockResolvedValue({
      uploadUrl: 'https://api.cloudinary.com/v1_1/demo/image/upload',
      apiKey: 'k',
      timestamp: 1,
      signature: 's',
      folder: 'eventra/events/e1',
      publicId: 'abc',
      allowedFormats: 'jpg,jpeg,png,webp',
      maxBytes: 5 * 1024 * 1024,
    });
    const setCover = vi.spyOn(eventsApi, 'setCover').mockResolvedValue(testEvent());
    renderWithProviders(<EventMediaManager event={testEvent()} />);

    const file = new File(['x'], 'cover.jpg', { type: 'image/jpeg' });
    await userEvent.upload(await screen.findByTestId('cover-input'), file);
    await waitFor(() =>
      expect(setCover).toHaveBeenCalledWith('o1', 'e1', 'eventra/events/e1/abc', null),
    );
    expect(eventsApi.mediaSignature).toHaveBeenCalledWith('o1', 'e1', 'cover');
  });

  it('reorders and removes gallery images', async () => {
    const image = (id: string) => ({
      id,
      url: null,
      thumbnailUrl: null,
      alt: null,
      width: 800,
      height: 600,
    });
    const event: OrganizerEvent = testEvent({ gallery: [image('g1'), image('g2')] });
    const reorder = vi.spyOn(eventsApi, 'reorderGallery').mockResolvedValue(event);
    const remove = vi.spyOn(eventsApi, 'removeGalleryImage').mockResolvedValue(event);
    renderWithProviders(<EventMediaManager event={event} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Move image 1 later' }));
    await waitFor(() => expect(reorder).toHaveBeenCalledWith('o1', 'e1', ['g2', 'g1']));
    await userEvent.click(screen.getByRole('button', { name: 'Remove image 2' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('o1', 'e1', 'g2'));
    expect(screen.getByText(/2 of 10 images/)).toBeInTheDocument();
  });

  it('explains when uploads are not configured', async () => {
    vi.spyOn(accountApi, 'capabilities').mockResolvedValue({
      googleEnabled: false,
      avatarUploadsEnabled: false,
    });
    renderWithProviders(<EventMediaManager event={testEvent()} />);
    expect(await screen.findByText('Image uploads are not configured')).toBeInTheDocument();
  });
});

describe('venues', () => {
  it('lists venues and creates one with a physical location', async () => {
    vi.spyOn(venuesApi, 'list').mockResolvedValue({
      items: [venue()],
      pagination: { page: 1, limit: 100, totalItems: 1, totalPages: 1 },
    });
    const create = vi
      .spyOn(venuesApi, 'create')
      .mockResolvedValue(venue({ id: 'v2', name: 'Rooftop' }));
    renderRoutes(routes, '/organizer/o1/venues');

    expect(await screen.findByText('Shilpakala Vedika')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New venue' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('radio', { name: /Online/ })).not.toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Rooftop');
    await userEvent.type(within(dialog).getByLabelText(/City/), 'Pune');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Parking' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create venue' }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]![1]).toMatchObject({
      name: 'Rooftop',
      facilities: ['parking'],
      location: { type: 'offline', city: 'Pune', countryCode: 'IN' },
    });
  });

  it('fills the event location from a saved venue', async () => {
    vi.spyOn(venuesApi, 'list').mockResolvedValue({
      items: [venue()],
      pagination: { page: 1, limit: 100, totalItems: 1, totalPages: 1 },
    });
    const onChange = vi.fn();
    function Harness() {
      const [value, setValue] = useState({ type: 'offline' as const, countryCode: 'IN' });
      return (
        <VenuePicker
          organizationId="o1"
          value={value}
          onChange={(next) => {
            setValue(next as typeof value);
            onChange(next);
          }}
        />
      );
    }
    renderWithProviders(<Harness />);
    await userEvent.click(await screen.findByRole('combobox', { name: 'Venue' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Shilpakala Vedika' }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ venueId: 'v1', city: 'Hyderabad', postalCode: '500081' }),
    );
    expect(screen.getByText(/HITEC City, Hyderabad/)).toBeInTheDocument();
  });
});
