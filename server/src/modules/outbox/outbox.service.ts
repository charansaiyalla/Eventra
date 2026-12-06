import { model, Schema, type ClientSession, type Types } from 'mongoose';
import type { Logger } from 'pino';

import { baseSchemaOptions } from '../../infrastructure/database/mongoose.config.js';
import { isDuplicateKey } from '../../utils/mongo.js';

/**
 * Transactional outbox. Side effects that must follow a committed state change
 * (emails, refunds, notifications) are written as messages IN THE SAME
 * TRANSACTION as the change, then delivered by the `outbox-dispatch`
 * maintenance task with retries. So an email or refund is never lost if the
 * process dies after commit, never sent for a change that rolled back, and a
 * failing email never rolls back a booking or payment.
 */
const outboxSchema = new Schema(
  {
    type: { type: String, required: true, maxlength: 60 },
    payload: { type: Schema.Types.Mixed, required: true },
    /** Optional: the same logical message is enqueued at most once. */
    dedupeKey: { type: String, default: undefined, maxlength: 200 },
    status: { type: String, enum: ['pending', 'processing', 'done', 'failed'], default: 'pending' },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: () => new Date() },
    lockedUntil: { type: Date, default: null },
    lastError: { type: String, default: null, maxlength: 500 },
    completedAt: { type: Date, default: null },
  },
  { ...baseSchemaOptions, collection: 'outbox_messages' },
);
outboxSchema.index({ status: 1, nextAttemptAt: 1 }, { name: 'due' });
outboxSchema.index(
  { dedupeKey: 1 },
  {
    unique: true,
    name: 'dedupe_unique',
    partialFilterExpression: { dedupeKey: { $type: 'string' } },
  },
);

export const OutboxMessageModel = model('OutboxMessage', outboxSchema);

export type OutboxHandler = (
  payload: Record<string, unknown>,
  messageId: Types.ObjectId,
) => Promise<void>;

const MAX_ATTEMPTS = 10;
const LOCK_MS = 2 * 60_000;

export class OutboxService {
  private readonly handlers = new Map<string, OutboxHandler>();

  constructor(private readonly logger: Logger) {}

  register(type: string, handler: OutboxHandler): void {
    this.handlers.set(type, handler);
  }

  /** Enqueue inside the caller's transaction. Duplicate `dedupeKey`s are ignored. */
  async enqueue(
    session: ClientSession | null,
    type: string,
    payload: Record<string, unknown>,
    dedupeKey?: string,
  ): Promise<void> {
    // Inside a transaction a duplicate-key error aborts the whole transaction,
    // so check first; a concurrent duplicate surfaces as a write conflict and
    // the transaction is retried (and then sees the committed message).
    if (session && dedupeKey) {
      const exists = await OutboxMessageModel.exists({ dedupeKey }).session(session);
      if (exists) return;
    }
    try {
      await OutboxMessageModel.create(
        [{ type, payload, ...(dedupeKey && { dedupeKey }) }],
        session ? { session } : {},
      );
    } catch (err) {
      if (!session && dedupeKey && isDuplicateKey(err, 'dedupe_unique')) return;
      throw err;
    }
  }

  /** Delivers due messages; each is claimed with a lease so concurrent dispatchers never double-send. */
  async dispatchDue(now = new Date(), limit = 50): Promise<{ done: number; failed: number }> {
    const result = { done: 0, failed: 0 };
    for (let i = 0; i < limit; i += 1) {
      const message = await OutboxMessageModel.findOneAndUpdate(
        {
          $or: [
            { status: 'pending', nextAttemptAt: { $lte: now } },
            { status: 'processing', lockedUntil: { $lte: now } },
          ],
        },
        {
          $set: { status: 'processing', lockedUntil: new Date(now.getTime() + LOCK_MS) },
          $inc: { attempts: 1 },
        },
        { returnDocument: 'after', sort: { nextAttemptAt: 1 } },
      ).lean();
      if (!message) break;
      const handler = this.handlers.get(message.type);
      try {
        if (!handler) throw new Error(`No handler registered for ${message.type}`);
        await handler(message.payload as Record<string, unknown>, message._id);
        await OutboxMessageModel.updateOne(
          { _id: message._id, status: 'processing' },
          { $set: { status: 'done', completedAt: new Date(), lockedUntil: null, lastError: null } },
        );
        result.done += 1;
      } catch (err) {
        const exhausted = message.attempts >= MAX_ATTEMPTS;
        await OutboxMessageModel.updateOne(
          { _id: message._id, status: 'processing' },
          {
            $set: {
              status: exhausted ? 'failed' : 'pending',
              lockedUntil: null,
              nextAttemptAt: new Date(
                Date.now() + Math.min(2 ** message.attempts * 15_000, 3_600_000),
              ),
              lastError: err instanceof Error ? err.message.slice(0, 500) : 'unknown error',
            },
          },
        );
        result.failed += 1;
        this.logger.warn(
          { err, type: message.type, attempt: message.attempts },
          'Outbox delivery failed',
        );
      }
    }
    return result;
  }
}
