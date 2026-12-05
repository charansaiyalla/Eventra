import type { TicketType } from '@eventra/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/lib/api/api-client';
import { useAuthStore } from '@/stores/auth-store';
import { testEvent, testSession } from '@/test/fixtures';
import { renderWithProviders } from '@/test/render';

import { ticketsApi } from './api';
import { TicketManager } from './TicketManager';

const ticket = (overrides: Partial<TicketType> = {}): TicketType => ({
  id: 't1',
  eventId: 'e1',
  name: 'General admission',
  description: null,
  kind: 'general',
  price: 49_900,
  currency: 'INR',
  capacity: 100,
  availableQuantity: 80,
  reservedQuantity: 5,
  soldQuantity: 15,
  salesStartAt: null,
  salesEndAt: null,
  minPerOrder: 1,
  maxPerOrder: 10,
  perCustomerLimit: null,
  visibility: 'visible',
  status: 'active',
  displayOrder: 0,
  saleState: 'on_sale',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  version: 2,
  ...overrides,
});

beforeEach(() => {
  useAuthStore.getState().setSession(testSession());
  vi.spyOn(apiClient, 'request').mockResolvedValue({
    data: { success: true, message: 'ok', data: [], meta: { requestId: 'x' } },
  });
});
afterEach(() => vi.restoreAllMocks());

describe('ticket manager', () => {
  it('shows price, sale state and inventory breakdown', async () => {
    vi.spyOn(ticketsApi, 'list').mockResolvedValue([
      ticket(),
      ticket({
        id: 't2',
        name: 'VIP',
        saleState: 'sold_out',
        price: 0,
        availableQuantity: 0,
        reservedQuantity: 0,
        soldQuantity: 100,
      }),
    ]);
    renderWithProviders(<TicketManager event={testEvent({ status: 'published' })} canManage />);

    expect(await screen.findByText(/General admission · ₹499/)).toBeInTheDocument();
    expect(screen.getByText('15 sold · 5 reserved · 80 available of 100')).toBeInTheDocument();
    expect(screen.getByText('Sold out')).toBeInTheDocument();
    expect(screen.getByText(/Free/)).toBeInTheDocument();
  });

  it('creates a ticket type converting rupees to integer paise', async () => {
    vi.spyOn(ticketsApi, 'list').mockResolvedValue([]);
    const create = vi.spyOn(ticketsApi, 'create').mockResolvedValue(ticket());
    renderWithProviders(<TicketManager event={testEvent()} canManage />);

    await userEvent.click(await screen.findByRole('button', { name: /Add ticket type/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Early bird');
    await userEvent.type(within(dialog).getByLabelText(/Price/), '1,499.50');
    await userEvent.type(within(dialog).getByLabelText(/^Capacity/), '250');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add ticket type' }));

    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0]![2]).toMatchObject({
      name: 'Early bird',
      price: 149_950,
      capacity: 250,
      minPerOrder: 1,
      maxPerOrder: 10,
      perCustomerLimit: null,
      visibility: 'visible',
    });
  });

  it('validates locally before calling the API', async () => {
    vi.spyOn(ticketsApi, 'list').mockResolvedValue([]);
    const create = vi.spyOn(ticketsApi, 'create');
    renderWithProviders(<TicketManager event={testEvent()} canManage />);

    await userEvent.click(await screen.findByRole('button', { name: /Add ticket type/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Bad');
    await userEvent.type(within(dialog).getByLabelText(/Price/), '0.50');
    await userEvent.type(within(dialog).getByLabelText(/^Capacity/), '10');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add ticket type' }));
    expect(await within(dialog).findByText('Paid tickets cost at least ₹1')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('sends the known version when editing and hides controls without permission', async () => {
    vi.spyOn(ticketsApi, 'list').mockResolvedValue([ticket()]);
    const update = vi.spyOn(ticketsApi, 'update').mockResolvedValue(ticket());
    const { unmount } = renderWithProviders(<TicketManager event={testEvent()} canManage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit General admission' }));
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save ticket type' }),
    );
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]![3]).toMatchObject({
      price: 49_900,
      capacity: 100,
      expectedVersion: 2,
    });
    unmount();

    renderWithProviders(<TicketManager event={testEvent()} canManage={false} />);
    expect(await screen.findByText('General admission')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edit/ })).not.toBeInTheDocument();
  });
});
