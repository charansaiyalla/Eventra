import type { RequestHandler } from 'express';
import type { Logger } from 'pino';

import type { AppConfig } from './config/app.config.js';
import { createDirectDispatcher } from './infrastructure/email/create-email.js';
import { EmailService } from './infrastructure/email/email.service.js';
import type { EmailDispatcher } from './infrastructure/email/email.types.js';
import { logger as defaultLogger } from './infrastructure/logging/logger.js';
import { MediaService } from './infrastructure/media/cloudinary.js';
import { createAuthenticate } from './middleware/authenticate.middleware.js';
import { AuditService } from './modules/audit/audit.service.js';
import { AuthService } from './modules/auth/auth.service.js';
import { CategoriesService } from './modules/catalog/categories.service.js';
import { EventsService } from './modules/events/events.service.js';
import {
  GoogleAuthLibraryVerifier,
  type GoogleTokenVerifier,
} from './modules/auth/google-verifier.js';
import { SessionService } from './modules/auth/session.service.js';
import { VerificationTokenService } from './modules/auth/verification-token.service.js';
import { OrganizationsService } from './modules/organizations/organizations.service.js';
import { RolesService } from './modules/organizations/roles.service.js';
import { TeamService } from './modules/organizations/team.service.js';
import { AccountService } from './modules/users/account.service.js';

/** Application services, built once per app. Tests replace external edges (email, Google). */
export interface Services {
  logger: Logger;
  audit: AuditService;
  email: EmailService;
  sessions: SessionService;
  verificationTokens: VerificationTokenService;
  auth: AuthService;
  authenticate: RequestHandler;
  media: MediaService;
  accounts: AccountService;
  organizations: OrganizationsService;
  team: TeamService;
  roles: RolesService;
  categories: CategoriesService;
  events: EventsService;
}

export interface ServiceOverrides {
  emailDispatcher?: EmailDispatcher;
  googleVerifier?: GoogleTokenVerifier;
  logger?: Logger;
}

export function createServices(config: AppConfig, overrides: ServiceOverrides = {}): Services {
  const logger = overrides.logger ?? defaultLogger;
  const audit = new AuditService(logger.child({ component: 'audit' }));
  const email = new EmailService(
    overrides.emailDispatcher ?? createDirectDispatcher(config, logger),
  );
  const sessions = new SessionService(config.auth, audit, logger.child({ component: 'sessions' }));
  const verificationTokens = new VerificationTokenService(config.auth.tokenHashSecret);
  const google = overrides.googleVerifier ?? new GoogleAuthLibraryVerifier(config.google.clientId);
  const auth = new AuthService(
    config,
    sessions,
    verificationTokens,
    email,
    google,
    audit,
    logger.child({ component: 'auth' }),
  );

  const media = new MediaService(config.media);
  const accounts = new AccountService(
    config,
    auth,
    sessions,
    verificationTokens,
    email,
    media,
    audit,
  );
  const organizations = new OrganizationsService(config, media, audit);
  // Organization owners must hand over ownership before deleting their account.
  accounts.registerDeletionBlocker(organizations.ownershipBlocker);
  const team = new TeamService(config, email, audit);
  const roles = new RolesService(audit);
  const categories = new CategoriesService(media, audit);
  const events = new EventsService(categories, media, audit);

  return {
    logger,
    media,
    accounts,
    organizations,
    team,
    roles,
    categories,
    events,
    audit,
    email,
    sessions,
    verificationTokens,
    auth,
    authenticate: createAuthenticate(sessions),
  };
}
