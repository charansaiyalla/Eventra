import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { signIn, state } from './helpers';

/**
 * Automated accessibility (axe-core, WCAG 2.0/2.1/2.2 A + AA rules) and
 * responsive checks (no horizontal page scroll) on key pages at phone, tablet,
 * laptop and desktop widths. Automated rules catch only part of WCAG; the
 * manual checklist lives in docs/accessibility.md.
 */
const VIEWPORTS = [
  { name: 'mobile', width: 375, height: 812 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'laptop', width: 1280, height: 800 },
  { name: 'desktop', width: 1920, height: 1080 },
];
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function audit(page: Page, label: string) {
  // Let lazy routes, queries and entrance animations settle.
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(400);
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const violations = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    nodes: v.nodes.length,
    sample: v.nodes[0]?.target.join(' '),
  }));
  if (violations.length) console.log(`[a11y] ${label}`, JSON.stringify(violations));
  expect(violations, `${label}: axe violations`).toEqual([]);
}

async function noHorizontalScroll(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${label}: horizontal overflow in px`).toBeLessThanOrEqual(0);
}

async function check(page: Page, path: string, label: string, heading?: RegExp) {
  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto(path);
    if (heading) await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await noHorizontalScroll(page, `${label} @${vp.name}`);
    // axe once per page at the two extremes (rules are layout-independent except reflow/target size).
    if (vp.name === 'mobile' || vp.name === 'desktop') await audit(page, `${label} @${vp.name}`);
  }
}

test('public pages are accessible and responsive', async ({ page }) => {
  const s = await state(page);
  await check(page, '/', 'home');
  await check(page, '/events?q=jazz', 'search');
  await check(page, `/events/${s.eventSlug}`, 'event detail', /Midnight Jazz Live/);
  await check(page, '/categories', 'categories');
  await check(page, '/help', 'help');
  await check(page, '/login', 'login');
  await check(page, '/register', 'register');
});

test('customer pages are accessible and responsive', async ({ page }) => {
  await signIn(page, 'customer@e2e.test');
  await check(page, '/account/bookings', 'my bookings');
  await check(page, '/account/tickets', 'my tickets');
  await check(page, '/account/profile', 'profile');
});

test('organizer pages are accessible and responsive', async ({ page }) => {
  const s = await state(page);
  await signIn(page, 'owner@example.com', '/organizer');
  const base = `/organizer/${s.organizationId}`;
  await check(page, `${base}/dashboard`, 'organizer dashboard');
  await check(page, `${base}/events`, 'organizer events');
  await check(page, `${base}/bookings`, 'organizer bookings');
  await check(page, `${base}/finance`, 'finance');
});

test('super admin pages are accessible and responsive', async ({ page }) => {
  await signIn(page, 'admin@e2e.test', '/admin');
  await check(page, '/admin', 'admin dashboard');
  await check(page, '/admin/users', 'admin users');
  await check(page, '/admin/oversight', 'admin oversight');
});
