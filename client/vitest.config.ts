import { defineConfig, mergeConfig } from 'vitest/config';

import viteConfig from './vite.config.ts';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      restoreMocks: true,
      css: false,
      // UI tests type into real inputs; under parallel load (pnpm check runs
      // server and client suites together) 5 s is too tight.
      testTimeout: 20_000,
    },
  }),
);
