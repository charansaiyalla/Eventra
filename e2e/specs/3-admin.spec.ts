import { expect, test } from '@playwright/test';

import { signIn, state } from './helpers';

test('super admin: dashboard → users → organization → moderation → payments → plans → audit → settings', async ({
  page,
}) => {
  const s = await state(page);

  // 1. Sign in as the seeded super admin
  await signIn(page, 'admin@e2e.test', '/admin');

  // 2. Platform dashboard
  await page.goto('/admin');
  await expect(page.getByText('Platform controls · actions are audited')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Platform overview' })).toBeVisible();

  // 3. Search users
  await page.goto('/admin/users');
  await page.getByRole('textbox', { name: 'Search' }).fill('customer@e2e');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Cora Customer' })).toBeVisible();

  // 4. Review an organization
  await page.goto('/admin/organizations');
  await page.locator('tbody button').first().click();
  const org = page.getByRole('dialog');
  await expect(org.getByText('owner@example.com')).toBeVisible();
  await page.keyboard.press('Escape');

  // 5. Moderate an event: suspend, then restore (public page disappears meanwhile)
  await page.goto('/admin/moderation');
  await page.getByRole('button', { name: 'Midnight Jazz Live' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Suspend' }).click();
  await page.getByRole('textbox', { name: /Reason/ }).fill('E2E moderation check');
  await page.getByRole('button', { name: 'Suspend' }).last().click();
  await expect(page.getByRole('dialog').getByText('suspended').first()).toBeVisible();
  const publicPage = await page.request.get(`http://localhost:4199/api/v1/events/${s.eventSlug}`);
  expect(publicPage.status()).toBe(404);
  await page.getByRole('dialog').getByRole('button', { name: 'Restore' }).click();
  await page.getByRole('button', { name: 'Restore' }).last().click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Suspend' })).toBeVisible();
  await page.keyboard.press('Escape');

  // 6. Payments and refunds (read-only oversight)
  await page.goto('/admin/oversight?tab=payments');
  await expect(page.getByRole('cell', { name: /captured/ }).first()).toBeVisible();
  await page.getByRole('tab', { name: 'Refunds' }).click();
  await expect(page.getByRole('tab', { name: 'Refunds', selected: true })).toBeVisible();

  // 7. Plans
  await page.goto('/admin/plans');
  await page.getByRole('button', { name: /New plan/ }).click();
  const plan = page.getByRole('dialog');
  await plan.getByRole('textbox', { name: /^Key/ }).fill('e2e-pro');
  await plan.getByRole('textbox', { name: /^Name/ }).fill('E2E Pro');
  await plan.getByRole('button', { name: 'Save plan' }).click();
  await expect(page.getByText('E2E Pro')).toBeVisible();

  // 9. Change a permitted platform setting
  await page.goto('/admin/settings');
  await page.getByRole('switch', { name: 'Attendee reviews' }).click();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved')).toBeVisible();
  await page.getByRole('switch', { name: 'Attendee reviews' }).click();
  await page.getByRole('button', { name: 'Save settings' }).click();

  // 8. Audit log shows what just happened
  await page.goto('/admin/audit-log?action=event.moderation');
  await expect(page.getByRole('cell', { name: 'event.moderation.suspend' })).toBeVisible();
  await page.goto('/admin/audit-log?action=platform.settings_updated');
  await expect(page.getByRole('cell', { name: 'platform.settings_updated' }).first()).toBeVisible();
});
