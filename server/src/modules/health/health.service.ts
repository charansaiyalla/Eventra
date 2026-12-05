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
   * down or when any critical dependency check fails. Non-critical failures
   * are reported in `dependencies` without affecting the status.
   */
  async getReadiness(): Promise<ReadinessStatus> {
    const acceptingRequests = !this.lifecycle.isShuttingDown;
    const dependencies = acceptingRequests ? await this.lifecycle.runReadinessChecks() : {};
    const criticalDependenciesUp = Object.values(dependencies).every(
      (d) => d.status === 'up' || !d.critical,
    );

    return {
      status: acceptingRequests && criticalDependenciesUp ? 'ready' : 'not_ready',
      application: { acceptingRequests },
      dependencies,
      timestamp: new Date().toISOString(),
    };
  }
}
