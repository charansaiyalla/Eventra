import { describe, expect, it } from 'vitest';

import { AppLifecycle } from '../../src/infrastructure/lifecycle/app-lifecycle.js';

describe('AppLifecycle', () => {
  it('only begins shutdown once', () => {
    const lifecycle = new AppLifecycle();

    expect(lifecycle.beginShutdown()).toBe(true);
    expect(lifecycle.beginShutdown()).toBe(false);
    expect(lifecycle.isShuttingDown).toBe(true);
  });

  it('marks a readiness check that exceeds its timeout as down', async () => {
    const lifecycle = new AppLifecycle();
    lifecycle.registerReadinessCheck({
      name: 'slow',
      timeoutMs: 20,
      check: () => new Promise((resolve) => setTimeout(resolve, 500)),
    });

    const results = await lifecycle.runReadinessChecks();

    expect(results.slow).toMatchObject({ status: 'down', error: 'timed out after 20ms' });
  });

  it('runs shutdown hooks in reverse order and continues past failures', async () => {
    const lifecycle = new AppLifecycle();
    const calls: string[] = [];
    const failures: string[] = [];

    lifecycle.registerShutdownHook({
      name: 'database',
      run: () => {
        calls.push('database');
        return Promise.resolve();
      },
    });
    lifecycle.registerShutdownHook({
      name: 'queue',
      run: () => {
        calls.push('queue');
        return Promise.reject(new Error('queue close failed'));
      },
    });

    await lifecycle.runShutdownHooks((hook) => failures.push(hook.name));

    expect(calls).toEqual(['queue', 'database']);
    expect(failures).toEqual(['queue']);
  });
});
