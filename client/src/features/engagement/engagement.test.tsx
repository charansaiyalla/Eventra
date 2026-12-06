import { ALL_PERMISSIONS, type Campaign, type EventAnalytics } from '@eventra/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { accountApi } from '@/features/account/api';
import { eventsApi } from '@/features/events/api';
import { orgApi } from '@/features/organizations/api';
import { apiClient } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { testOrganization, testSession } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { engagementApi } from './api';
import { EventReviews } from './EventReviews';

const page = { page: 1, limit: 20, totalItems: 1, totalPages: 1 };

beforeEach(() => {
  useAuthStore.getState().setSession(testSession());
  vi.spyOn(accountApi, 'capabilities').mockResolvedValue({
    googleEnabled: false,
    avatarUploadsEnabled: false,
  });
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
  vi.spyOn(orgApi, 'mine').mockResolvedValue([]);
});
afterEach(() => vi.restoreAllMocks());

describe('notifications', () => {
  it('shows the unread badge and the latest notifications', async () => {
    vi.spyOn(engagementApi, 'unreadCount').mockResolvedValue({ count: 2 });
    vi.spyOn(engagementApi, 'notifications').mockResolvedValue({
      items: [
        {
          id: 'n1',
          type: 'tickets_issued',
          title: 'Your tickets for Midnight Jazz are ready',
          body: '2 tickets with QR codes.',
          link: '/account/tickets',
          read: false,
          createdAt: '2026-12-01T10:00:00.000Z',
        },
      ],
      pagination: page,
    });
    const markAll = vi.spyOn(engagementApi, 'markAllRead').mockResolvedValue({ updated: 2 });
    renderRoutes(routes, '/account/notifications');

    expect(
      await screen.findByRole('button', { name: 'Notifications, 2 unread' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Your tickets for Midnight Jazz are ready')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(markAll).toHaveBeenCalled());
  });

  it('keeps marketing off until the user opts in', async () => {
    vi.spyOn(engagementApi, 'preferences').mockResolvedValue({
      email: { marketing: false, reviews: true },
      inApp: { reviews: true },
      marketingConsentAt: null,
    });
    const update = vi.spyOn(engagementApi, 'updatePreferences').mockResolvedValue({
      email: { marketing: true, reviews: true },
      inApp: { reviews: true },
      marketingConsentAt: '2026-12-06T10:00:00.000Z',
    });
    renderRoutes(routes, '/account/settings/notifications');
    const toggle = await screen.findByRole('switch', { name: 'Marketing emails from organizers' });
    expect(toggle).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Bookings, tickets and refunds' })).toBeDisabled();
    await userEvent.click(toggle);
    await waitFor(() => expect(update).toHaveBeenCalledWith({ email: { marketing: true } }));
  });
});

describe('reviews', () => {
  const summary = {
    average: 4.5,
    count: 2,
    distribution: [0, 0, 0, 1, 1] as [number, number, number, number, number],
  };

  it('lets checked-in attendees review and shows verified reviews', async () => {
    vi.spyOn(engagementApi, 'trackView').mockResolvedValue({ counted: true });
    vi.spyOn(engagementApi, 'reviews').mockResolvedValue({
      items: [
        {
          id: 'r1',
          eventId: 'e1',
          rating: 5,
          title: 'Brilliant',
          body: 'Great sound and crowd.',
          authorName: 'Ravi K.',
          createdAt: '2026-12-01T10:00:00.000Z',
        },
      ],
      summary,
      pagination: { ...page, limit: 10 },
    });
    vi.spyOn(engagementApi, 'myReview').mockResolvedValue({
      eligible: true,
      reason: null,
      review: null,
    });
    const create = vi.spyOn(engagementApi, 'createReview').mockResolvedValue({
      eligible: false,
      reason: 'You already reviewed this event.',
      review: {
        id: 'r2',
        eventId: 'e1',
        rating: 4,
        title: null,
        body: 'Lovely evening overall.',
        authorName: 'Asha R.',
        createdAt: '2026-12-02T10:00:00.000Z',
        status: 'pending',
      },
    });
    renderRoutes(
      [{ path: '/events/:slug', element: <EventReviews slug="midnight-jazz" trackViews /> }],
      '/events/midnight-jazz',
    );

    expect(await screen.findByText('Brilliant')).toBeInTheDocument();
    expect(screen.getByText(/4.5 · 2 reviews/)).toBeInTheDocument();
    await waitFor(() => expect(engagementApi.trackView).toHaveBeenCalledWith('midnight-jazz'));

    const submit = await screen.findByRole('button', { name: 'Submit review' });
    expect(submit).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '4 stars' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: /^Review/ }),
      'Lovely evening overall.',
    );
    await userEvent.click(submit);
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith('midnight-jazz', {
        rating: 4,
        title: null,
        body: 'Lovely evening overall.',
      }),
    );
    expect(await screen.findByText('Your review is awaiting moderation.')).toBeInTheDocument();
  });

  it('does not offer the form to people who did not attend', async () => {
    vi.spyOn(engagementApi, 'trackView').mockResolvedValue({ counted: true });
    vi.spyOn(engagementApi, 'reviews').mockResolvedValue({
      items: [],
      summary: { average: null, count: 0, distribution: [0, 0, 0, 0, 0] },
      pagination: { page: 1, limit: 10, totalItems: 0, totalPages: 0 },
    });
    vi.spyOn(engagementApi, 'myReview').mockResolvedValue({
      eligible: false,
      reason: 'Only attendees who checked in with a ticket can review this event.',
      review: null,
    });
    renderRoutes(
      [
        {
          path: '/events/:slug',
          element: <EventReviews slug="midnight-jazz" trackViews={false} />,
        },
      ],
      '/events/midnight-jazz',
    );
    expect(await screen.findByText('No reviews yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit review' })).not.toBeInTheDocument();
    expect(engagementApi.trackView).not.toHaveBeenCalled();
  });
});

describe('studio engagement pages', () => {
  beforeEach(() => {
    vi.spyOn(orgApi, 'get').mockResolvedValue(testOrganization(ALL_PERMISSIONS));
  });

  it('shows traffic and conversion', async () => {
    const analytics: EventAnalytics = {
      range: { from: '2026-11-06T00:00:00.000Z', to: '2026-12-06T00:00:00.000Z' },
      totals: {
        views: 120,
        uniqueVisitors: 80,
        reservations: 12,
        confirmedBookings: 8,
        ticketsSold: 14,
        conversionRate: 0.1,
      },
      dailyViews: [{ date: '2026-12-06', value: 120 }],
      dailyUniqueVisitors: [{ date: '2026-12-06', value: 80 }],
      dailyTicketsSold: [{ date: '2026-12-06', value: 14 }],
      topEvents: [
        {
          eventId: 'e1',
          title: 'Midnight Jazz',
          views: 120,
          uniqueVisitors: 80,
          confirmedBookings: 8,
          conversionRate: 0.1,
        },
      ],
      ticketTypes: [{ name: 'General', sold: 14 }],
      includesSales: true,
    };
    vi.spyOn(engagementApi, 'analytics').mockResolvedValue(analytics);
    renderRoutes(routes, '/organizer/o1/analytics');
    expect(await screen.findByText('120', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getAllByText('10.0%').length).toBeGreaterThan(0);
  });

  it('sends a campaign only after preview and explicit confirmation', async () => {
    const draft: Campaign = {
      id: 'c1',
      name: 'Encore',
      subject: 'Encore night',
      body: 'We are back.',
      audience: 'past_customers',
      eventId: null,
      eventTitle: null,
      status: 'draft',
      recipientCount: 0,
      sentCount: 0,
      failedCount: 0,
      skippedCount: 0,
      createdAt: '2026-12-01T10:00:00.000Z',
      sentAt: null,
      completedAt: null,
    };
    vi.spyOn(engagementApi, 'campaigns').mockResolvedValue([draft]);
    vi.spyOn(engagementApi, 'coupons').mockResolvedValue([]);
    vi.spyOn(eventsApi, 'list').mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 20, totalItems: 0, totalPages: 0 },
    });
    vi.spyOn(engagementApi, 'previewCampaign').mockResolvedValue({
      subject: 'Encore night',
      html: '<p>We are back.</p>',
      text: 'We are back.',
      eligibleRecipients: 3,
      excludedNoConsent: 5,
      excludedUnsubscribed: 1,
    });
    const send = vi
      .spyOn(engagementApi, 'sendCampaign')
      .mockResolvedValue({ ...draft, status: 'sending', recipientCount: 3 });
    renderRoutes(routes, '/organizer/o1/marketing');

    await userEvent.click(await screen.findByRole('button', { name: /Preview & send/ }));
    const dialog = await screen.findByRole('dialog');
    const sendButton = within(dialog).getByRole('button', { name: /Send to/ });
    expect(sendButton).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Load preview' }));
    expect(await within(dialog).findByText('3 recipient(s)')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: /Send to 3 recipient/ }));
    await waitFor(() => expect(send).toHaveBeenCalledWith('o1', 'c1', 3));
  });

  it('lists permitted reports and downloads CSV', async () => {
    vi.spyOn(engagementApi, 'reports').mockResolvedValue([
      { type: 'sales', label: 'Sales', description: 'Every booking.', permission: 'booking.read' },
    ]);
    const download = vi.spyOn(engagementApi, 'downloadReport').mockResolvedValue();
    renderRoutes(routes, '/organizer/o1/reports');
    await userEvent.click(await screen.findByRole('button', { name: /Download CSV/ }));
    await waitFor(() => expect(download).toHaveBeenCalledWith('o1', 'sales', '', ''));
  });
});

describe('unsubscribe', () => {
  it('unsubscribes with one click from the email link', async () => {
    useAuthStore.getState().clear();
    vi.spyOn(engagementApi, 'unsubscribeInfo').mockResolvedValue({
      organizationName: 'Midnight Sound',
    });
    const unsubscribe = vi
      .spyOn(engagementApi, 'unsubscribe')
      .mockResolvedValue({ organizationName: 'Midnight Sound' });
    renderRoutes(routes, '/unsubscribe?token=abc.def');
    await userEvent.click(await screen.findByRole('button', { name: 'Unsubscribe' }));
    await waitFor(() => expect(unsubscribe).toHaveBeenCalledWith('abc.def'));
    expect(await screen.findByText(/You.re unsubscribed/)).toBeInTheDocument();
  });
});
