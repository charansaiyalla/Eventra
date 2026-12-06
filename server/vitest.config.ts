import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Tests never read server/.env; they build their own config explicitly.
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
    },
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Process entry points and operator scripts are exercised by smoke tests, not unit tests.
      exclude: ['src/server.ts', 'src/worker.ts', 'src/scripts/**', 'src/**/*.d.ts'],
      reporter: ['text-summary', 'json-summary', 'html'],
      reportsDirectory: 'coverage',
      // Ratchet just under the measured baseline (docs/testing.md), with higher
      // floors for money, inventory, tickets and authorization. Measured with
      // `pnpm test:coverage` (app + db projects together; needs MongoDB).
      thresholds: {
        statements: 84,
        branches: 71,
        functions: 85,
        lines: 87,
        'src/middleware/authorize.middleware.ts': { lines: 95, branches: 85 },
        'src/modules/checkin/**': { lines: 95, branches: 80 },
        'src/modules/refunds/**': { lines: 90, branches: 70 },
        'src/modules/reservations/**': { lines: 85, branches: 70 },
        'src/modules/bookings/**': { lines: 85, branches: 70 },
        'src/modules/payments/**': { lines: 80, branches: 65 },
        'src/modules/digital-tickets/**': { lines: 85, branches: 70 },
        'src/modules/auth/**': { lines: 85, branches: 70 },
      },
    },
    projects: [
      {
        extends: true,
        test: {
          // Unit + HTTP integration tests: no MongoDB, Redis or network needed.
          name: 'app',
          include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          // Feature integration tests (auth, accounts, organizations, RBAC)
          // against a real MongoDB replica set; no Redis needed.
          name: 'db',
          include: ['tests/db/**/*.test.ts'],
          globalSetup: ['tests/db/setup/wait-for-mongo.ts'],
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
      {
        extends: true,
        test: {
          // Real MongoDB replica set + Redis (docker compose up -d).
          name: 'infra',
          include: ['tests/infrastructure/**/*.test.ts'],
          globalSetup: ['tests/infrastructure/setup/wait-for-services.ts'],
          // Files share one test database and Redis DB; run them one at a time.
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
