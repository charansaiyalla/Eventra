import mongoose, { type ClientSession, type Connection } from 'mongoose';

type TransactionOptions = NonNullable<Parameters<ClientSession['startTransaction']>[0]>;

/**
 * Defaults for every Eventra transaction (replica set / Atlas):
 * - snapshot-consistent reads of majority-committed data,
 * - commits acknowledged by a majority, so they survive a primary failover,
 * - reads from the primary (required inside transactions),
 * - a bounded commit time so a stuck commit surfaces as an error.
 */
export const DEFAULT_TRANSACTION_OPTIONS: TransactionOptions = {
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  readPreference: 'primary',
  maxCommitTimeMS: 10_000,
};

export interface RunInTransactionOptions {
  /** Defaults to Mongoose's default connection. */
  connection?: Connection;
  transactionOptions?: TransactionOptions;
}

/**
 * Runs `work` inside a MongoDB transaction and returns its result.
 *
 * - Commits when `work` resolves; aborts and rethrows the original error when it throws.
 * - Retries the whole callback on `TransientTransactionError` and retries the
 *   commit on `UnknownTransactionCommitResult` (driver `withTransaction`
 *   semantics, bounded to 120 s). `work` may therefore run more than once:
 *   it must be idempotent and must NOT call external services (payments,
 *   email, HTTP). Do those after the transaction commits.
 * - Always ends the session, on success and on failure.
 * - Operations inside `work` use the session automatically
 *   (transactionAsyncLocalStorage); passing `{ session }` explicitly is still
 *   recommended for clarity.
 *
 * Use it only when several writes must succeed or fail together; single
 * document writes are already atomic.
 */
export async function runInTransaction<T>(
  work: (session: ClientSession) => Promise<T>,
  { connection = mongoose.connection, transactionOptions }: RunInTransactionOptions = {},
): Promise<T> {
  // Mongoose's helper wraps the driver's withTransaction(), resets document
  // state between retries and ends the session in all cases.
  return connection.transaction(work, { ...DEFAULT_TRANSACTION_OPTIONS, ...transactionOptions });
}
