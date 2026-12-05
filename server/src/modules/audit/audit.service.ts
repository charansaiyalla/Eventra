import type { ClientSession } from 'mongoose';
import type { Logger } from 'pino';

import type { RequestContext } from '../../utils/request-context.js';

import { AuditLogModel } from './audit-log.model.js';

export interface AuditEntry {
  action: string;
  actorUserId?: string | null;
  organizationId?: string | null;
  target?: { type: string; id: string };
  /** Non-sensitive context only. Never tokens, passwords or full emails of third parties. */
  metadata?: Record<string, unknown>;
  context?: Pick<RequestContext, 'ipAddress' | 'requestId'>;
}

/**
 * Records security and organization events. Inside a transaction the entry is
 * part of it (and failures abort it); outside one, a failed audit write is
 * logged and does not fail the user's request.
 */
export class AuditService {
  constructor(private readonly logger: Logger) {}

  async record(entry: AuditEntry, session?: ClientSession): Promise<void> {
    const doc = {
      action: entry.action,
      actorUserId: entry.actorUserId ?? null,
      organizationId: entry.organizationId ?? null,
      targetType: entry.target?.type ?? null,
      targetId: entry.target?.id ?? null,
      metadata: entry.metadata ?? {},
      ipAddress: entry.context?.ipAddress ?? null,
      requestId: entry.context?.requestId ?? null,
    };

    if (session) {
      await AuditLogModel.create([doc], { session });
      return;
    }
    try {
      await AuditLogModel.create(doc);
    } catch (err) {
      this.logger.error({ err, action: entry.action }, 'Failed to write audit log entry');
    }
  }
}
