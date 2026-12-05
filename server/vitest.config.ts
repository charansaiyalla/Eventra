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
