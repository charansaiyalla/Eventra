import { createServer, type Server } from 'node:http';

import { createApp } from './app.js';
import { appConfig } from './config/app.config.js';
import { loadInfrastructureConfig } from './config/infrastructure.config.js';
import { Infrastructure } from './infrastructure/infrastructure.js';
import { AppLifecycle } from './infrastructure/lifecycle/app-lifecycle.js';
import { logger } from './infrastructure/logging/logger.js';

const lifecycle = new AppLifecycle();
let server: Server | undefined;

/** Resolves once the HTTP server has stopped and all in-flight requests finished. */
function closeHttpServer(httpServer: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    httpServer.close((err) => (err ? reject(err) : resolve()));
    // Keep-alive sockets with no request in progress would otherwise hold close() open.
    httpServer.closeIdleConnections();
  });
}

async function shutdown(reason: string, exitCode: number): Promise<void> {
  if (!lifecycle.beginShutdown()) return; // Already shutting down.

  process.exitCode = exitCode;
  logger.info({ reason }, 'Shutdown started: no longer accepting new requests');

  // Last resort if in-flight requests or hooks hang past the deadline.
  const forceExitTimer = setTimeout(() => {
    logger.error({ timeoutMs: appConfig.shutdownTimeoutMs }, 'Graceful shutdown timed out');
    server?.closeAllConnections();
    process.exit(1);
  }, appConfig.shutdownTimeoutMs);

  try {
    if (server?.listening) {
      await closeHttpServer(server);
      logger.info('HTTP server closed');
    }
    // Closes Redis, then MongoDB (and future queue producers first).
    await lifecycle.runShutdownHooks((hook, err) => {
      process.exitCode = 1;
      logger.error({ err, hook: hook.name }, 'Shutdown hook failed');
    });
    logger.info('Shutdown complete');
  } catch (err) {
    process.exitCode = 1;
    logger.error({ err }, 'Error during shutdown');
  } finally {
    clearTimeout(forceExitTimer);
  }
  // No process.exit(): with every handle closed, Node exits by itself after the
  // logger has flushed, using process.exitCode.
}

async function start(): Promise<void> {
  // Infrastructure first: never accept traffic without a working database.
  // Hooks are registered before connecting so a partial startup is cleaned up.
  const infrastructure = new Infrastructure(loadInfrastructureConfig(), logger);
  infrastructure.registerWith(lifecycle);
  await infrastructure.connect();

  const httpServer = createServer(createApp({ config: appConfig, lifecycle }));
  server = httpServer;

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(appConfig.port, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  logger.info(
    `Eventra API listening on http://localhost:${appConfig.port}${appConfig.apiPrefix} (${appConfig.nodeEnv})`,
  );
}

process.once('SIGINT', () => void shutdown('SIGINT', 0));
process.once('SIGTERM', () => void shutdown('SIGTERM', 0));

process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  void shutdown('unhandledRejection', 1);
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  void shutdown('uncaughtException', 1);
});

start().catch((err: unknown) => {
  logger.fatal({ err, port: appConfig.port }, 'Failed to start Eventra API');
  void shutdown('startup failure', 1);
});
