import { expect, type Page } from '@playwright/test';

export const API = 'http://localhost:4199';
export const PASSWORD = 'correct-Horse-battery-9';

export interface E2EState {
  organizationId: string;
  eventId: string;
  eventSlug: string;
}

export async function state(page: Page): Promise<E2EState> {
  const res = await page.request.get(`${API}/__e2e/state`);
  return (await res.json()) as E2EState;
}

export async function signIn(page: Page, email: string, next = '/'): Promise<void> {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/**
 * Replaces Razorpay Checkout in the browser with a stub that completes a TEST
 * payment through the E2E API (fake gateway, test signature) and hands the
 * response to the app's real success handler. No real money, no Razorpay call.
 */
export async function stubRazorpay(page: Page): Promise<void> {
  await page.route('https://checkout.razorpay.com/v1/checkout.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.Razorpay = function (options) {
        return {
          on: function () {},
          open: function () {
            fetch('${API}/__e2e/pay/' + options.order_id, { method: 'POST' })
              .then(function (r) { return r.json(); })
              .then(function (response) { options.handler(response); });
          },
        };
      };`,
    }),
  );
}

export async function dispatchOutbox(page: Page): Promise<void> {
  await page.request.post(`${API}/__e2e/dispatch`);
}
