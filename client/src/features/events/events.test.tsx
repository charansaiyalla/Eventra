import { ALL_PERMISSIONS, type OrganizerEvent, type Permission } from '@eventra/shared';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { accountApi } from '@/features/account/api';
import { categoriesApi } from '@/features/catalog/api';
import { orgApi } from '@/features/organizations/api';
import { apiClient } from '@/lib/api/api-client';
import { isoToZonedInput, zonedInputToIso } from '@/lib/zoned-time';
import { useAuthStore } from '@/stores/auth-store';
import { testOrganization, testSession } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { eventsApi } from './api';
import { inputFromValues, valuesFromEvent } from './event-form';

export function testEvent(overrides: Partial<OrganizerEvent> = {}): OrganizerEvent {
  return {
    id: 'e1',
    organizationId: 'o1',
    title: 'Midnight Jazz',
    slug: 'midnight-jazz',
    summary: 'Live jazz',
    description: 'Three sets of live jazz with guests and a late bar.',
    category: { id: 'c1', name: 'Music', slug: 'music', isActive: true },
    subcategory: null,
    tags: ['jazz'],
    startsAt: '2026-12-24T14:30:00.000Z',
    endsAt: '2026-12-24T17:30:00.000Z',
    timezone: 'Asia/Kolkata',
    salesStartAt: null,
    salesEndAt: null,
    location: {
      type: 'offline',
      venueId: null,
      venueName: 'Lamakaan',
      addressLine: null,
      area: null,
      city: 'Hyderabad',
      cityKey: 'hyderabad',
      stateCode: 'TG',
      state: 'Telangana',
      countryCode: 'IN',
      postalCode: null,
      formattedAddress: 'Lamakaan, Hyderabad, Telangana, India',
      coordinates: null,
      onlinePlatform: null,
    },
    coverImage: null,
    gallery: [],
    policies: { ageLimit: 18, refundPolicyText: null, additionalInfo: null },
    visibility: 'public',
    status: 'draft',
    isFeatured: false,
    pricing: { currency: 'INR', minPrice: null, maxPrice: null, available: false },
    publishedAt: null,
    cancellation: null,
    archivedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    version: 3,
    ...overrides,
  };
}

function mockOrg(permissions: Permission[] = ALL_PERMISSIONS) {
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
  vi.spyOn(categoriesApi, 'listPublic').mockResolvedValue([
    {
      id: 'c1',
      name: 'Music',
      slug: 'music',
      description: null,
      icon: 'music',
      imageUrl: null,
      parentId: null,
      isFeatured: false,
      children: [],
    },
  ]);
});
afterEach(() => vi.restoreAllMocks());

describe('zoned time', () => {
  it('converts wall-clock times in the event time zone, not the browser zone', () => {
    expect(zonedInputToIso('2026-12-24T20:00', 'Asia/Kolkata')).toBe('2026-12-24T14:30:00.000Z');
    expect(zonedInputToIso('2026-07-01T09:00', 'America/New_York')).toBe(
      '2026-07-01T13:00:00.000Z',
    );
    expect(isoToZonedInput('2026-12-24T14:30:00.000Z', 'Asia/Kolkata')).toBe('2026-12-24T20:00');
    expect(zonedInputToIso('', 'UTC')).toBeNull();
  });

  it('round-trips an event through the wizard form', () => {
    const event = testEvent();
    const input = inputFromValues(valuesFromEvent(event));
    expect(input).toMatchObject({
      title: event.title,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      categoryId: 'c1',
      subcategoryId: null,
      tags: ['jazz'],
      policies: { ageLimit: 18 },
      location: { type: 'offline', city: 'Hyderabad', stateCode: 'TG' },
    });
  });
});

describe('event wizard', () => {
  it('keeps values across steps and creates the draft on save', async () => {
    mockOrg();
    const create = vi
      .spyOn(eventsApi, 'create')
      .mockResolvedValue(testEvent({ id: 'e9', title: 'Rooftop Sessions' }));
    vi.spyOn(eventsApi, 'get').mockResolvedValue(
      testEvent({ id: 'e9', title: 'Rooftop Sessions' }),
    );
    const { router } = renderRoutes(routes, '/organizer/o1/events/new');

    await userEvent.type(await screen.findByLabelText(/Title/), 'Rooftop Sessions');
    await userEvent.click(screen.getByRole('button', { name: /Next/ }));
    await userEvent.type(
      await screen.findByLabelText('Description'),
      'An acoustic evening on the roof.',
    );
    await userEvent.click(screen.getByRole('button', { name: /Back/ }));
    expect(screen.getByLabelText(/Title/)).toHaveValue('Rooftop Sessions');

    await userEvent.click(screen.getByRole('button', { name: /Save draft/ }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]![1]).toMatchObject({
      title: 'Rooftop Sessions',
      description: 'An acoustic evening on the roof.',
      location: null,
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/organizer/o1/events/e9/edit'),
    );
  });

  it('requires a title before saving', async () => {
    mockOrg();
    const create = vi.spyOn(eventsApi, 'create');
    renderRoutes(routes, '/organizer/o1/events/new');
    await userEvent.click(await screen.findByRole('button', { name: /Save draft/ }));
    expect(await screen.findByText('Give the event a title to save it')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });
});

describe('event detail', () => {
  it('blocks publishing until the event is ready, listing what is missing', async () => {
    mockOrg();
    vi.spyOn(eventsApi, 'get').mockResolvedValue(testEvent());
    vi.spyOn(eventsApi, 'readiness').mockResolvedValue({
      ready: false,
      issues: [{ field: 'startsAt', message: 'Set a start date and time' }],
      warnings: [],
    });
    renderRoutes(routes, '/organizer/o1/events/e1');
    expect(await screen.findByRole('link', { name: /Set a start date and time/ })).toHaveAttribute(
      'href',
      '/organizer/o1/events/e1/edit?step=schedule',
    );
    expect(screen.getByRole('button', { name: /Publish/ })).toBeDisabled();
  });

  it('publishes with the current version after confirmation', async () => {
    mockOrg();
    vi.spyOn(eventsApi, 'get').mockResolvedValue(testEvent());
    vi.spyOn(eventsApi, 'readiness').mockResolvedValue({ ready: true, issues: [], warnings: [] });
    const publish = vi
      .spyOn(eventsApi, 'publish')
      .mockResolvedValue(testEvent({ status: 'published' }));
    renderRoutes(routes, '/organizer/o1/events/e1');

    await userEvent.click(await screen.findByRole('button', { name: /Publish/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(publish).toHaveBeenCalledWith('o1', 'e1', 3));
  });

  it('requires a cancellation reason and hides actions without permission', async () => {
    mockOrg(['organization.read', 'event.read', 'event.cancel']);
    vi.spyOn(eventsApi, 'get').mockResolvedValue(testEvent({ status: 'published' }));
    vi.spyOn(eventsApi, 'readiness').mockResolvedValue({ ready: true, issues: [], warnings: [] });
    const cancel = vi
      .spyOn(eventsApi, 'cancel')
      .mockResolvedValue(testEvent({ status: 'cancelled' }));
    renderRoutes(routes, '/organizer/o1/events/e1');

    expect(await screen.findByRole('button', { name: /Cancel event/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Edit/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Unpublish/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Cancel event/ }));
    const confirm = await screen.findByRole('button', { name: 'Cancel event' });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Reason/), 'Artist unwell, show cannot go on');
    await userEvent.click(confirm);
    await waitFor(() =>
      expect(cancel).toHaveBeenCalledWith('o1', 'e1', 'Artist unwell, show cannot go on'),
    );
  });
});
