import { expect, test } from '@playwright/test';

import { signIn, state } from './helpers';

test('organizer: studio → draft event + ticket type → performance, bookings, attendees, check-in, finance, marketing', async ({
  page,
}) => {
  const s = await state(page);
  const base = `/organizer/${s.organizationId}`;

  // 1. Sign in
  await signIn(page, 'owner@example.com', '/organizer');

  // 2. Choose the organization (switcher / organizer home)
  await page.goto(`${base}/dashboard`);
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('Midnight Jazz Live').first()).toBeVisible();

  // 3–4. Create an event and save the draft
  await page.goto(`${base}/events/new`);
  await page.getByRole('textbox', { name: /^Title/ }).fill('E2E Rooftop Session');
  await page.getByRole('button', { name: /Save draft/ }).click();
  await expect(page).toHaveURL(/\/events\/[a-f0-9]{24}\/edit/);
  const draftUrl = page.url();
  const draftId = /events\/([a-f0-9]{24})/.exec(draftUrl)![1]!;

  // 7. Ticket type on the draft
  await page.goto(`${base}/events/${draftId}`);
  await page
    .getByRole('button', { name: /Add ticket type/ })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: /^Name/ }).fill('Early bird');
  await dialog.getByLabel(/Price/).fill('299');
  await dialog.getByLabel(/Capacity/).fill('50');
  await dialog.getByRole('button', { name: 'Add ticket type' }).click();
  await expect(page.getByText('Early bird').first()).toBeVisible();

  // 8. Publishing is blocked until the draft is complete (readiness list).
  await expect(page.getByText('Complete these before publishing:')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Publish/ })).toBeDisabled();

  // 9. Event performance (seeded, published event with the customer's booking)
  await page.goto(`${base}/events/${s.eventId}`);
  await expect(page.getByRole('heading', { name: 'Operations' })).toBeVisible();

  // 10. Bookings
  await page.goto(`${base}/bookings`);
  await expect(page.getByText('Cora Customer').first()).toBeVisible();

  // 11. Attendees
  await page.goto(`${base}/events/${s.eventId}/attendees`);
  const ticketCell = page.locator('td span.font-mono').first();
  await expect(ticketCell).toHaveText(/TKT-/);
  const ticketId = (await ticketCell.textContent())!.trim();

  // 12. Check-in (typed ticket ID), then a second attempt is rejected
  await page.goto(`${base}/events/${s.eventId}/check-in`);
  await page.getByRole('textbox', { name: 'Ticket ID' }).fill(ticketId);
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByText('Admit', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Ticket ID' }).fill(ticketId);
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByText('Already used', { exact: true }).first()).toBeVisible();

  // 13. Revenue
  await page.goto(`${base}/finance`);
  await expect(page.getByText('Paid via Razorpay')).toBeVisible();
  // The customer's captured payment appears in the transaction ledger.
  await expect(page.getByRole('cell', { name: /^payment$/i }).first()).toBeVisible();

  // 14. Coupons and campaigns
  await page.goto(`${base}/marketing`);
  await expect(page.getByText('JAZZ10')).toBeVisible();
  await page.getByRole('button', { name: /New campaign/ }).click();
  const campaign = page.getByRole('dialog');
  await campaign.getByRole('textbox', { name: /Internal name/ }).fill('E2E thanks');
  await campaign.getByRole('combobox', { name: 'Audience' }).click();
  await page.getByRole('option', { name: 'All past customers' }).click();
  await campaign.getByRole('textbox', { name: /Subject/ }).fill('Thanks for coming');
  await campaign.getByRole('textbox', { name: /Message/ }).fill('See you at the next show!');
  await campaign.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('E2E thanks')).toBeVisible();
});
