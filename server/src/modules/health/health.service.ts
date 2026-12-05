import type { HealthStatus, ReadinessStatus } from '@eventra/shared';

import type { AppConfig } from '../../config/app.config.js';
import type { AppLifecycle } from '../../infrastructure/lifecycle/app-lifecycle.js';

export class HealthService {
  constructor(
    private readonly config: Pick<AppConfig, 'serviceName' | 'nodeEnv'>,
    private readonly lifecycle: AppLifecycle,
  ) {}

  /** Liveness: the process is up and the event loop is serving requests. */
  getHealth(): HealthStatus {
    return {
      status: 'healthy',
      service: this.config.serviceName,
      environment: this.config.nodeEnv,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Readiness: should a load balancer send traffic here? False while shutting
   * down or when any registered dependency check fails. With no checks
   * registered yet, `dependencies` is empty: nothing is claimed about
   * MongoDB or Redis until those modules register real checks.
   */
  async getReadiness(): Promise<ReadinessStatus> {
    const acceptingRequests = !this.lifecycle.isShuttingDown;
    const dependencies = acceptingRequests ? await this.lifecycle.runReadinessChecks() : {};
    const allDependenciesUp = Object.values(dependencies).every((d) => d.status === 'up');

    return {
      status: acceptingRequests && allDependenciesUp ? 'ready' : 'not_ready',
      application: { acceptingRequests },
      dependencies,
      timestamp: new Date().toISOString(),
    };
  }
}
