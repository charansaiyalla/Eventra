import type { IssuedTicket } from '@eventra/shared';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '@/app/routes';
import { accountApi } from '@/features/account/api';
import { apiClient } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { testSession } from '@/test/fixtures';
import { renderRoutes } from '@/test/render';

import { myTicketsApi } from './api';

const issuedTicket = (overrides: Partial<IssuedTicket> = {}): IssuedTicket => ({
  id: 't1',
  ticketId: 'TKT-ABCDEFGH23',
  sequence: 1,
  status: 'valid',
  bookingId: 'b1',
  bookingReference: 'EVT-ABCD2345',
  ticketTypeId: 'tt1',
  ticketName: 'General admission',
  price: 49_900,
  currency: 'INR',
  holderName: 'Asha Rao',
  event: {
    id: 'e1',
    slug: 'midnight-jazz',
    title: 'Midnight Jazz',
    startsAt: '2026-12-24T14:30:00.000Z',
    endsAt: '2026-12-24T17:30:00.000Z',
    timezone: 'Asia/Kolkata',
    venueName: 'Blue Room',
    address: 'Banjara Hills, Hyderabad',
    online: false,
  },
  issuedAt: '2026-12-01T10:00:00.000Z',
  checkedInAt: null,
  cancelledAt: null,
  revokedAt: null,
  revocationReason: null,
  ...overrides,
});

const pagination = { page: 1, limit: 12, totalItems: 1, totalPages: 1 };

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

describe('my tickets', () => {
  it('lists tickets by tab and switches filters', async () => {
    const list = vi
      .spyOn(myTicketsApi, 'list')
      .mockResolvedValue({ items: [issuedTicket()], pagination });
    renderRoutes(routes, '/account/tickets');

    expect(await screen.findByText('Midnight Jazz')).toBeInTheDocument();
    expect(screen.getByText('TKT-ABCDEFGH23')).toBeInTheDocument();
    expect(screen.getByText('Valid')).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith('upcoming', 1, expect.anything());

    list.mockResolvedValue({ items: [], pagination: { ...pagination, totalItems: 0 } });
    await userEvent.click(screen.getByRole('tab', { name: 'Cancelled' }));
    expect(await screen.findByText('No cancelled tickets')).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith('cancelled', 1, expect.anything());
  });

  it('shows the QR code for a valid ticket and downloads the PDF', async () => {
    vi.spyOn(myTicketsApi, 'get').mockResolvedValue(issuedTicket());
    vi.spyOn(myTicketsApi, 'qr').mockResolvedValue({
      ticketId: 'TKT-ABCDEFGH23',
      qrDataUrl: 'data:image/svg+xml;base64,PHN2Zy8+',
      generatedAt: '2026-12-01T10:00:00.000Z',
    });
    const download = vi.spyOn(myTicketsApi, 'downloadTicket').mockResolvedValue();
    renderRoutes(routes, '/account/tickets/TKT-ABCDEFGH23');

    const img = await screen.findByRole('img', { name: 'QR code for ticket TKT-ABCDEFGH23' });
    expect(img).toHaveAttribute('src', 'data:image/svg+xml;base64,PHN2Zy8+');
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Download PDF/ }));
    await waitFor(() =>
      expect(download).toHaveBeenCalledWith(
        expect.objectContaining({ ticketId: 'TKT-ABCDEFGH23' }),
      ),
    );
  });

  it('never shows a code for a revoked ticket and explains why', async () => {
    vi.spyOn(myTicketsApi, 'get').mockResolvedValue(
      issuedTicket({ status: 'revoked', revocationReason: 'Duplicate purchase' }),
    );
    const qr = vi.spyOn(myTicketsApi, 'qr');
    renderRoutes(routes, '/account/tickets/TKT-ABCDEFGH23');

    expect(await screen.findByText('No scannable code')).toBeInTheDocument();
    expect(screen.getByText(/Reason: Duplicate purchase/)).toBeInTheDocument();
    expect(qr).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Refresh code/ })).not.toBeInTheDocument();
  });
});
