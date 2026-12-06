import {
  ALL_PERMISSIONS,
  type AttendeeDetail,
  type CheckinResult,
  type CheckinStats,
} from '@eventra/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { eventsApi } from '@/features/events/api';
import { orgApi } from '@/features/organizations/api';
import { apiClient } from '@/lib/api/api-client';
import { ApiError } from '@/lib/api/api-error';
import { useAuthStore } from '@/stores/auth-store';
import { testEvent, testOrganization, testSession } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { checkinApi } from './api';

const stats: CheckinStats = {
  eventId: 'e1',
  admissible: 10,
  checkedIn: 4,
  remaining: 6,
  voided: 1,
  rejectedScans: 2,
  lastHourCheckIns: 3,
  byTicketType: [{ ticketTypeId: 'tt1', name: 'General', checkedIn: 4, admissible: 10 }],
};

const accepted: CheckinResult = {
  result: 'accepted',
  accepted: true,
  message: 'Checked in. Welcome!',
  attendee: {
    ticketId: 'TKT-ABCDEFGH23',
    holderName: 'Asha Rao',
    ticketName: 'General',
    bookingReference: 'EVT-ABCD2345',
    status: 'used',
    checkedInAt: '2026-12-24T14:00:00.000Z',
    checkedInByName: 'Sam',
  },
  scannedAt: '2026-12-24T14:00:00.000Z',
};

beforeEach(() => {
  useAuthStore.getState().setSession(testSession());
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
  vi.spyOn(orgApi, 'mine').mockResolvedValue([]);
  vi.spyOn(eventsApi, 'get').mockResolvedValue(testEvent({ status: 'published' }));
  vi.spyOn(checkinApi, 'stats').mockResolvedValue(stats);
  vi.spyOn(checkinApi, 'logs').mockResolvedValue([]);
});
afterEach(() => vi.restoreAllMocks());

describe('scanner', () => {
  beforeEach(() => {
    vi.spyOn(orgApi, 'get').mockResolvedValue(testOrganization(ALL_PERMISSIONS));
  });

  it('verifies a typed ticket ID and shows who to admit', async () => {
    const scan = vi.spyOn(checkinApi, 'scan').mockResolvedValue(accepted);
    renderRoutes(routes, '/organizer/o1/events/e1/check-in');

    expect(await screen.findByText('4 / 10')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Ticket ID'), 'TKT-ABCDEFGH23');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() =>
      expect(scan).toHaveBeenCalledWith('o1', 'e1', 'TKT-ABCDEFGH23', 'manual_entry'),
    );
    expect(await screen.findByText('Admit')).toBeInTheDocument();
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
  });

  it('shows rejections clearly', async () => {
    vi.spyOn(checkinApi, 'scan').mockResolvedValue({
      ...accepted,
      result: 'already_used',
      accepted: false,
      message: 'This ticket was already used.',
    });
    renderRoutes(routes, '/organizer/o1/events/e1/check-in');
    await userEvent.type(await screen.findByLabelText('Ticket ID'), 'TKT-ABCDEFGH23');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByText('Already used')).toBeInTheDocument();
    expect(screen.getByText(/by Sam/)).toBeInTheDocument();
  });

  it('never admits on a network failure and offers a retry', async () => {
    const scan = vi
      .spyOn(checkinApi, 'scan')
      .mockRejectedValueOnce(
        new ApiError({ message: 'Network error', status: null, code: 'NETWORK_ERROR' }),
      )
      .mockResolvedValueOnce(accepted);
    renderRoutes(routes, '/organizer/o1/events/e1/check-in');
    await userEvent.type(await screen.findByLabelText('Ticket ID'), 'TKT-ABCDEFGH23');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByText('Not verified')).toBeInTheDocument();
    expect(screen.getByText(/needs an internet connection/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry verification' }));
    expect(await screen.findByText('Admit')).toBeInTheDocument();
    expect(scan).toHaveBeenCalledTimes(2);
  });

  it('explains a blocked camera and keeps manual entry available', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi
          .fn()
          .mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError')),
      },
    });
    renderRoutes(routes, '/organizer/o1/events/e1/check-in');
    await userEvent.click(await screen.findByRole('button', { name: /Start camera/ }));
    expect(await screen.findByText('Camera access was blocked')).toBeInTheDocument();
    expect(screen.getByLabelText('Ticket ID')).toBeEnabled();
  });

  it('denies roles without checkin.scan', async () => {
    vi.mocked(orgApi.get).mockResolvedValue(testOrganization(['event.read', 'checkin.read']));
    renderRoutes(routes, '/organizer/o1/events/e1/check-in');
    expect(await screen.findByText('Access denied')).toBeInTheDocument();
    expect(screen.queryByLabelText('Ticket ID')).not.toBeInTheDocument();
  });
});

describe('attendees', () => {
  beforeEach(() => {
    vi.spyOn(orgApi, 'get').mockResolvedValue(testOrganization(ALL_PERMISSIONS));
  });

  const detail = (overrides: Partial<AttendeeDetail> = {}): AttendeeDetail => ({
    ticketId: 'TKT-ABCDEFGH23',
    holderName: 'Asha Rao',
    holderEmail: 'asha@example.com',
    ticketTypeId: 'tt1',
    ticketName: 'General',
    bookingId: 'b1',
    bookingReference: 'EVT-ABCD2345',
    status: 'used',
    checkedInAt: '2026-12-24T14:00:00.000Z',
    checkedInByName: 'Sam',
    issuedAt: '2026-12-01T00:00:00.000Z',
    price: 49_900,
    currency: 'INR',
    revocationReason: null,
    history: [],
    ...overrides,
  });

  it('searches attendees and reverses a check-in with a reason', async () => {
    const list = vi.spyOn(checkinApi, 'attendees').mockResolvedValue({
      items: [detail()],
      pagination: { page: 1, limit: 25, totalItems: 1, totalPages: 1 },
    });
    vi.spyOn(checkinApi, 'attendee').mockResolvedValue(detail());
    const reverse = vi
      .spyOn(checkinApi, 'reverse')
      .mockResolvedValue(detail({ status: 'valid', checkedInAt: null }));
    renderRoutes(routes, '/organizer/o1/events/e1/attendees');

    await userEvent.type(await screen.findByLabelText('Search'), 'asha');
    await userEvent.click(screen.getByRole('button', { name: 'Search attendees' }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        'o1',
        'e1',
        expect.objectContaining({ q: 'asha', filter: 'all' }),
        expect.anything(),
      ),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Asha Rao' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /Reverse check-in…/ }));
    const confirm = within(dialog).getByRole('button', { name: 'Reverse check-in' });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Reason for reversal/), 'Wrong person');
    await userEvent.click(confirm);
    await waitFor(() =>
      expect(reverse).toHaveBeenCalledWith('o1', 'e1', 'TKT-ABCDEFGH23', 'Wrong person'),
    );
  });
});
