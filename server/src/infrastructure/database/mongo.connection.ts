import mongoose, { type Connection, type ConnectOptions } from 'mongoose';
import type { Logger } from 'pino';

import type { MongoConfig } from '../../config/infrastructure.config.js';
import { backoffDelay, DependencyUnavailableError, sleep } from '../dependency-error.js';
import { redactConnectionString } from '../redact.js';

import { configureMongoose } from './mongoose.config.js';

export type MongoStatus = 'disconnected' | 'connecting' | 'connected' | 'disconnecting';

const READY_STATES: Record<number, MongoStatus> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

interface MongoDatabaseOptions {
  config: MongoConfig;
  logger: Logger;
  /**
   * Defaults to Mongoose's default connection, which `mongoose.model()` models
   * use. Tests pass an isolated `mongoose.createConnection()`.
   */
  connection?: Connection;
}

/**
 * Owns the lifecycle of one MongoDB connection: startup with bounded retries,
 * event logging, status, readiness ping and graceful close. Independent of
 * Express; `server.ts` decides when to connect and disconnect.
 */
export class MongoDatabase {
  readonly connection: Connection;
  private readonly config: MongoConfig;
  private readonly log: Logger;
  private readonly target: string;
  private connectPromise: Promise<void> | null = null;
  private closing = false;
  /** True during startup attempts, which report their own failures. */
  private starting = false;

  constructor({ config, logger, connection }: MongoDatabaseOptions) {
    configureMongoose();
    this.config = config;
    this.connection = connection ?? mongoose.connection;
    this.log = logger.child({ component: 'mongodb' });
    this.target = redactConnectionString(config.uri);
    this.attachEventListeners();
  }

  get status(): MongoStatus {
    return READY_STATES[this.connection.readyState] ?? 'disconnected';
  }

  get isConnected(): boolean {
    return this.status === 'connected';
  }

  /**
   * Connects once. Concurrent or repeated calls share the same attempt.
   * Retries with exponential backoff, then throws DependencyUnavailableError.
   */
  connect(): Promise<void> {
    if (this.isConnected) return Promise.resolve();
    this.connectPromise ??= this.connectWithRetry().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private connectionOptions(): ConnectOptions {
    return {
      dbName: this.config.dbName,
      appName: this.config.appName,
      serverSelectionTimeoutMS: this.config.serverSelectionTimeoutMs,
      connectTimeoutMS: this.config.connectTimeoutMs,
      maxPoolSize: this.config.maxPoolSize,
      // Writes are acknowledged by a majority and retried once on transient
      // network errors; reads retry likewise. Both are driver defaults on
      // replica sets, set explicitly so they cannot drift.
      retryWrites: true,
      retryReads: true,
      writeConcern: { w: 'majority' },
    };
  }

  private async connectWithRetry(): Promise<void> {
    this.starting = true;
    try {
      await this.attemptConnections();
    } finally {
      this.starting = false;
    }
  }

  private async attemptConnections(): Promise<void> {
    const maxAttempts = this.config.startupRetries + 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      this.closing = false;
      this.log.info(
        { target: this.target, dbName: this.config.dbName, attempt },
        'Connecting to MongoDB',
      );
      try {
        await this.connection.openUri(this.config.uri, this.connectionOptions());
        return;
      } catch (err) {
        const lastAttempt = attempt === maxAttempts;
        this.log[lastAttempt ? 'error' : 'warn'](
          { target: this.target, attempt, maxAttempts, reason: describeError(err) },
          'MongoDB connection attempt failed',
        );
        // Leave the connection object clean for the next attempt.
        await this.connection.close(true).catch(() => undefined);
        if (lastAttempt) {
          throw new DependencyUnavailableError(
            `MongoDB is unavailable after ${maxAttempts} connection attempt(s)`,
            { cause: err },
          );
        }
        await sleep(
          backoffDelay(attempt, this.config.retryBaseDelayMs, this.config.retryMaxDelayMs),
        );
      }
    }
  }

  /** Cheap liveness probe for readiness checks. Throws DependencyUnavailableError. */
  async ping(): Promise<void> {
    const db = this.connection.db;
    if (!this.isConnected || !db) {
      throw new DependencyUnavailableError(`MongoDB is ${this.status}`);
    }
    try {
      await db.command({ ping: 1 });
    } catch (err) {
      throw new DependencyUnavailableError('MongoDB did not respond to ping', { cause: err });
    }
  }

  /** Waits for in-flight operations, then closes the pool. Safe to call repeatedly. */
  async disconnect(): Promise<void> {
    if (this.connectPromise) await this.connectPromise.catch(() => undefined);
    if (this.status === 'disconnected') return;
    this.closing = true;
    await this.connection.close(false);
    this.log.info('MongoDB connection closed');
  }

  private attachEventListeners(): void {
    this.connection.on('connected', () =>
      this.log.info({ target: this.target, dbName: this.config.dbName }, 'MongoDB connected'),
    );
    this.connection.on('reconnected', () => this.log.info('MongoDB reconnected'));
    this.connection.on('disconnected', () => {
      // Expected during shutdown; anything else is a lost connection. The driver
      // keeps monitoring the server and reconnects on its own.
      if (!this.closing && !this.starting) {
        this.log.warn('MongoDB disconnected; the driver will keep retrying');
      }
    });
    this.connection.on('error', (err: unknown) => {
      if (!this.starting)
        this.log.error({ reason: describeError(err) }, 'MongoDB connection error');
    });
  }
}

/** Error name and message only; driver errors carry no credentials. */
function describeError(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}
