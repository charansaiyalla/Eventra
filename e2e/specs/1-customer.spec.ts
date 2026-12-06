import { expect, test } from '@playwright/test';

import { dispatchOutbox, signIn, state, stubRazorpay } from './helpers';

test('customer: discover → wishlist → reserve → coupon → test payment → ticket, QR, PDF, refund status', async ({
  page,
}) => {
  const s = await state(page);
  await stubRazorpay(page);

  // 1. Sign in
  await signIn(page, 'customer@e2e.test');

  // 2–3. Browse and search
  await page.goto('/events?q=Midnight');
  await expect(page.getByRole('link', { name: /Midnight Jazz Live/ }).first()).toBeVisible();

  // 4. Open the event
  await page.goto(`/events/${s.eventSlug}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Midnight Jazz Live' })).toBeVisible();

  // 5. Wishlist
  await page
    .getByRole('button', { name: /Save Midnight Jazz Live to wishlist/ })
    .first()
    .click();
  await expect(
    page.getByRole('button', { name: /Midnight Jazz Live/, pressed: true }).first(),
  ).toBeVisible();

  // 6–7. Select tickets and reserve
  const tickets = page.locator('#tickets');
  await tickets
    .getByRole('button', { name: /^More (?!Community)/ })
    .first()
    .click();
  await tickets.getByRole('button', { name: /Reserve tickets/ }).click();
  await expect(page).toHaveURL(/\/checkout\//);

  // 8. Coupon
  await page.getByLabel('Discount code').fill('JAZZ10');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText(/JAZZ10/).first()).toBeVisible();
  await page.getByLabel('I accept the terms').check();
  await page.getByRole('button', { name: /Continue to payment/ }).click();

  // 9. Test payment (Razorpay stub → fake gateway → real server-side verification)
  await expect(page).toHaveURL(/\/account\/bookings\//);
  await page.getByRole('button', { name: /^Pay / }).click();

  // 10. Confirmed booking
  await expect(page.getByText("You're going!")).toBeVisible();
  await dispatchOutbox(page);

  // 11. Digital ticket
  await page.reload();
  const ticketLink = page.locator('#tickets').getByRole('link').first();
  await expect(ticketLink).toBeVisible();
  await ticketLink.click();
  await expect(page).toHaveURL(/\/account\/tickets\/TKT-/);

  // 13. QR code
  await expect(page.getByRole('img', { name: /QR code for ticket TKT-/ })).toBeVisible();

  // 12. PDF download
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Download PDF/ }).click();
  expect((await download).suggestedFilename()).toMatch(/^eventra-TKT-.+\.pdf$/);

  // 14. Booking and refund status
  await page.getByRole('link', { name: /EVT-/ }).click();
  await expect(page.getByText('Confirmed').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: /Cancel|Refund/i }).first()).toBeVisible();

  // Notifications reached the customer.
  await page.goto('/account/notifications');
  await expect(page.getByText(/Your tickets for Midnight Jazz Live are ready/)).toBeVisible();
});
