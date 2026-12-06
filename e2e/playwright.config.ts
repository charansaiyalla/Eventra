import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end journeys against the real client + a test-only API
 * (server/tests/e2e/server.ts: real app and MongoDB, fake Razorpay/email/media).
 * Needs a MongoDB replica set: E2E_MONGODB_URI (default 127.0.0.1:27028, rs0).
 *
 *   pnpm test:e2e
 */
const API = 'http://localhost:4199';
const CLIENT = 'http://localhost:5199';

export default defineConfig({
  testDir: './specs',
  // Journeys share one seeded database: run them in order, one browser.
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: CLIENT,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...devices['Desktop Chrome'],
  },
  webServer: [
    {
      command: 'pnpm --filter @eventra/server e2e:server',
      url: `${API}/api/v1/health`,
      // Never attach to whatever else is running on the port.
      reuseExistingServer: false,
      timeout: 120_000,
      env: { NODE_ENV: 'test', E2E_CLIENT_URL: CLIENT, E2E_API_PORT: '4199' },
    },
    {
      command: 'pnpm --filter @eventra/client exec vite --port 5199 --strictPort',
      url: CLIENT,
      // Never attach to whatever else is running on the port.
      reuseExistingServer: false,
      timeout: 120_000,
      env: { VITE_API_BASE_URL: `${API}/api/v1` },
    },
  ],
});
