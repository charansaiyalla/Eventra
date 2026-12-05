import type { DependencyCheckResult } from '@eventra/shared';

/** A readiness probe for an external dependency (MongoDB, Redis, ...). */
export interface ReadinessCheck {
  name: string;
  /** Resolve when the dependency is usable; reject (or throw) when it is not. */
  check: () => Promise<void>;
  /** Maximum time to wait before the check counts as failed. */
  timeoutMs?: number;
}

/** Cleanup that must run after the HTTP server stops (close DB pools, queues, ...). */
export interface ShutdownHook {
  name: string;
  run: () => Promise<void>;
}

const DEFAULT_CHECK_TIMEOUT_MS = 2_000;

function withTimeout(promise: Promise<void>, timeoutMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Tracks whether this process should receive traffic and owns the extension
 * points future infrastructure modules plug into: readiness checks and
 * shutdown hooks.
 */
export class AppLifecycle {
  private shuttingDown = false;
  private readonly readinessChecks: ReadinessCheck[] = [];
  private readonly shutdownHooks: ShutdownHook[] = [];

  get isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  /** Returns false if shutdown had already begun. */
  beginShutdown(): boolean {
    if (this.shuttingDown) return false;
    this.shuttingDown = true;
    return true;
  }

  registerReadinessCheck(check: ReadinessCheck): void {
    this.readinessChecks.push(check);
  }

  registerShutdownHook(hook: ShutdownHook): void {
    this.shutdownHooks.push(hook);
  }

  async runReadinessChecks(): Promise<Record<string, DependencyCheckResult>> {
    const entries = await Promise.all(
      this.readinessChecks.map(async ({ name, check, timeoutMs }) => {
        const startedAt = performance.now();
        try {
          await withTimeout(check(), timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS);
          const result: DependencyCheckResult = {
            status: 'up',
            responseTimeMs: Math.round(performance.now() - startedAt),
          };
          return [name, result] as const;
        } catch (err) {
          const result: DependencyCheckResult = {
            status: 'down',
            responseTimeMs: Math.round(performance.now() - startedAt),
            error: err instanceof Error ? err.message : 'check failed',
          };
          return [name, result] as const;
        }
      }),
    );
    return Object.fromEntries(entries);
  }

  /** Runs hooks in reverse registration order (last opened, first closed). */
  async runShutdownHooks(onError: (hook: ShutdownHook, err: unknown) => void): Promise<void> {
    for (const hook of [...this.shutdownHooks].reverse()) {
      try {
        await hook.run();
      } catch (err) {
        onError(hook, err);
      }
    }
  }
}
