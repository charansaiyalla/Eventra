import type { EventDescriptionDraft, SalesInsights } from '@eventra/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { accountApi } from '@/features/account/api';
import { apiClient } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { testSession } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { aiApi } from './api';
import { EventDescriptionAssistant } from './EventDescriptionAssistant';
import { SalesInsightsPanel } from './SalesInsightsPanel';

const draft: EventDescriptionDraft = {
  summary: 'An evening of live jazz.',
  description: 'Join us for an evening of live jazz with local musicians and good company.',
  highlights: ['Live quartet'],
  sellingPoints: ['Great acoustics'],
  tags: ['jazz'],
  socialPost: 'Jazz night!',
  requiresReview: true,
  warnings: ["Price or amount: “₹299” isn't in your details"],
  model: 'claude-opus-5-5',
  generatedAt: '2026-12-06T10:00:00.000Z',
};

beforeEach(() => {
  useAuthStore.getState().setSession(testSession());
  vi.spyOn(accountApi, 'capabilities').mockResolvedValue({
    googleEnabled: false,
    avatarUploadsEnabled: false,
  });
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
});
afterEach(() => vi.restoreAllMocks());

describe('event description assistant', () => {
  it('generates a reviewable draft and only changes fields the organizer applies', async () => {
    const generate = vi.spyOn(aiApi, 'eventDescription').mockResolvedValue(draft);
    const onApply = vi.fn();
    renderRoutes(
      [
        {
          path: '/',
          element: (
            <EventDescriptionAssistant
              orgId="o1"
              context={{
                title: 'Midnight Jazz',
                category: 'Music',
                location: 'Blue Room',
                dateTime: '',
              }}
              current={{ summary: 'My own summary', description: '', tags: 'live' }}
              onApply={onApply}
            />
          ),
        },
      ],
      '/',
    );
    await userEvent.click(screen.getByRole('button', { name: /Write with AI/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('textbox', { name: /Title/ })).toHaveValue('Midnight Jazz');
    await userEvent.click(within(dialog).getByRole('button', { name: /Generate draft/ }));
    await waitFor(() =>
      expect(generate).toHaveBeenCalledWith(
        'o1',
        expect.objectContaining({ title: 'Midnight Jazz', tone: 'friendly' }),
      ),
    );
    expect(await within(dialog).findByText(/AI-generated draft/)).toBeInTheDocument();
    expect(within(dialog).getByText(/₹299/)).toBeInTheDocument();
    expect(onApply).not.toHaveBeenCalled();
    // Existing summary: the button says "Replace", empty description: "Use as".
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use as description' }));
    expect(onApply).toHaveBeenCalledWith('description', draft.description);
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Replace short description' }),
    );
    expect(onApply).toHaveBeenCalledWith('summary', draft.summary);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add tags' }));
    expect(onApply).toHaveBeenCalledWith('tags', 'live, jazz');
  });
});

describe('sales insights', () => {
  it('separates actual metrics from the AI interpretation', async () => {
    const insights: SalesInsights = {
      metrics: {
        range: { from: '2026-11-06T00:00:00.000Z', to: '2026-12-06T00:00:00.000Z' },
        views: 200,
        uniqueVisitors: 150,
        checkoutsStarted: 20,
        confirmedBookings: 12,
        ticketsSold: 18,
        conversionRate: 0.08,
        ticketTypes: [],
        events: [],
        finance: { captured: 500_000, refunded: 0, net: 500_000 },
        refundCount: 0,
        coupons: null,
        checkin: null,
      },
      sufficientData: true,
      interpretation: {
        headline: 'Steady demand.',
        observations: [
          {
            title: 'Conversion',
            detail: 'Eight percent of visitors booked.',
            metrics: ['conversionRate'],
          },
        ],
        suggestions: [{ title: 'Group tier', detail: 'Try a group ticket.' }],
        caveats: [],
      },
      generatedAt: '2026-12-06T10:00:00.000Z',
      cached: false,
      model: 'claude-opus-5-5',
      aiUnavailableReason: null,
    };
    vi.spyOn(aiApi, 'insights').mockResolvedValue(insights);
    renderRoutes(
      [{ path: '/', element: <SalesInsightsPanel orgId="o1" range={{ from: '', to: '' }} /> }],
      '/',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Generate insights' }));
    expect(await screen.findByText(/Actual metrics/)).toBeInTheDocument();
    expect(screen.getByText('8.0%')).toBeInTheDocument();
    expect(screen.getByText('AI interpretation')).toBeInTheDocument();
    expect(screen.getByText(/based on: conversionRate/)).toBeInTheDocument();
  });
});

describe('support assistant', () => {
  it('shows verified account facts separately from AI guidance', async () => {
    vi.spyOn(aiApi, 'support').mockResolvedValue({
      answer: 'Open My tickets to see your QR codes.',
      source: 'ai',
      accountFacts: [
        'Booking EVT-ABCD2345 for "Midnight Jazz": status confirmed, payment paid, tickets: 2 valid.',
      ],
      links: [{ path: '/account/tickets', label: 'My tickets' }],
      escalate: false,
      escalation: null,
    });
    renderRoutes(routes, '/help');
    await userEvent.type(
      await screen.findByRole('textbox', { name: /Your question/ }),
      'Where are my tickets?',
    );
    await userEvent.click(screen.getByRole('button', { name: /Ask/ }));
    expect(await screen.findByText('Verified from your account')).toBeInTheDocument();
    expect(screen.getByText('AI guidance')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'My tickets' })).toHaveAttribute(
      'href',
      '/account/tickets',
    );
  });
});

describe('recommendations', () => {
  it('lists recommended events with a reason', async () => {
    vi.spyOn(aiApi, 'recommendations').mockResolvedValue([
      {
        id: 'e9',
        slug: 'hamlet',
        title: 'Hamlet Tonight',
        startsAt: '2026-12-20T14:00:00.000Z',
        timezone: 'Asia/Kolkata',
        city: 'Hyderabad',
        categoryName: 'Theatre',
        coverImageUrl: null,
        priceFrom: 50_000,
        currency: 'INR',
        reasons: ['Because you like Theatre'],
      },
    ]);
    vi.spyOn((await import('@/features/customer/api')).customerApi, 'dashboard').mockResolvedValue({
      wishlist: { count: 0, upcoming: [] },
      upcomingBookings: [],
      recentActivity: [],
    });
    renderRoutes(routes, '/account');
    expect(await screen.findByText('Hamlet Tonight')).toBeInTheDocument();
    expect(screen.getByText('Because you like Theatre')).toBeInTheDocument();
  });
});
