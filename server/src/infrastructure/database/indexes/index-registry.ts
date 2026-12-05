import { AuditLogModel } from '../../../modules/audit/audit-log.model.js';
import { SessionModel } from '../../../modules/auth/session.model.js';
import { VerificationTokenModel } from '../../../modules/auth/verification-token.model.js';
import { UserModel } from '../../../modules/users/user.model.js';

import type { IndexedModel } from './index-manager.js';

/** Every model whose indexes `pnpm db:indexes` manages. Add new models here. */
export const indexedModels: readonly IndexedModel[] = [
  UserModel,
  SessionModel,
  VerificationTokenModel,
  AuditLogModel,
];
