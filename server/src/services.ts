import type { Worker } from 'bullmq';
import type { RequestHandler } from 'express';
import type { Logger } from 'pino';

import type { AppConfig } from './config/app.config.js';
import type { RedisConfig } from './config/infrastructure.config.js';
import { createDirectDispatcher } from './infrastructure/email/create-email.js';
import { EmailService } from './infrastructure/email/email.service.js';
import type { EmailDispatcher } from './infrastructure/email/email.types.js';
import type { MaintenanceTask } from './jobs/maintenance.js';
import { logger as defaultLogger } from './infrastructure/logging/logger.js';
import { MediaService } from './infrastructure/media/cloudinary.js';
import { HttpRazorpayGateway, type PaymentGateway } from './infrastructure/payments/razorpay.js';
import { AppError } from './utils/app-error.js';
import { createAuthenticate } from './middleware/authenticate.middleware.js';
import { AuditService } from './modules/audit/audit.service.js';
import { AuthService } from './modules/auth/auth.service.js';
import { CategoriesService } from './modules/catalog/categories.service.js';
import { EventMediaService } from './modules/events/event-media.service.js';
import { EventsService } from './modules/events/events.service.js';
import { MediaCleanupService } from './modules/media/media-cleanup.service.js';
import { BookingsService } from './modules/bookings/bookings.service.js';
import { CouponsService } from './modules/coupons/coupons.service.js';
import { AdminService } from './modules/admin/admin.service.js';
import { EventModerationService } from './modules/admin/event-moderation.js';
import { PlansService } from './modules/admin/plans.js';
import { PlatformSettingsService } from './modules/admin/platform-settings.js';
import { AnthropicProvider, type AiProvider } from './modules/ai/ai-provider.js';
import { AiFeaturesService } from './modules/ai/ai-features.service.js';
import { AiService } from './modules/ai/ai.service.js';
import { RecommendationsService } from './modules/ai/recommendations.service.js';
import { AnalyticsService } from './modules/analytics/analytics.service.js';
import { MarketingService } from './modules/marketing/marketing.service.js';
import { NotificationsService } from './modules/notifications/notifications.service.js';
import { ReportsService } from './modules/reports/reports.service.js';
import { ReviewsService } from './modules/reviews/reviews.service.js';
import { FinanceService } from './modules/studio/finance.service.js';
import { StudioService } from './modules/studio/studio.service.js';
import { CheckinService } from './modules/checkin/checkin.service.js';
import { IssuedTicketsService } from './modules/digital-tickets/issued-tickets.service.js';
import { DashboardService } from './modules/customers/dashboard.service.js';
import { WishlistService } from './modules/customers/wishlist.service.js';
import { EventSearchService } from './modules/marketplace/event-search.service.js';
import { MarketplaceService } from './modules/marketplace/marketplace.service.js';
import { registerCommerceNotifications } from './modules/notifications/commerce-notifications.js';
import { OutboxService } from './modules/outbox/outbox.service.js';
import { PaymentsService } from './modules/payments/payments.service.js';
import { RefundsService } from './modules/refunds/refunds.service.js';
import { PublicEventsService } from './modules/marketplace/public-events.service.js';
import {
  createReservationExpiryWorker,
  SweepOnlyScheduler,
  type ExpiryScheduler,
} from './modules/reservations/expiry-scheduler.js';
import { ReservationsService } from './modules/reservations/reservations.service.js';
import { TicketsService } from './modules/tickets/tickets.service.js';
import { VenuesService } from './modules/venues/venues.service.js';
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
  eventMedia: EventMediaService;
  venues: VenuesService;
  mediaCleanup: MediaCleanupService;
  tickets: TicketsService;
  publicEvents: PublicEventsService;
  marketplace: MarketplaceService;
  eventSearch: EventSearchService;
  wishlist: WishlistService;
  dashboard: DashboardService;
  reservations: ReservationsService;
  coupons: CouponsService;
  bookings: BookingsService;
  outbox: OutboxService;
  payments: PaymentsService;
  refunds: RefundsService;
  issuedTickets: IssuedTicketsService;
  checkin: CheckinService;
  studio: StudioService;
  finance: FinanceService;
  notifications: NotificationsService;
  reviews: ReviewsService;
  analytics: AnalyticsService;
  marketing: MarketingService;
  reports: ReportsService;
  platformSettings: PlatformSettingsService;
  plans: PlansService;
  eventModeration: EventModerationService;
  admin: AdminService;
  ai: AiService;
  aiFeatures: AiFeaturesService;
  recommendations: RecommendationsService;
  /** Periodic sweeps contributed by feature modules (see jobs/maintenance.ts). */
  maintenanceTasks: MaintenanceTask[];
  /** Extra BullMQ workers contributed by feature modules (created in the worker process). */
  workers: WorkerFactory[];
}

export type WorkerFactory = (
  redis: Pick<RedisConfig, 'url' | 'connectTimeoutMs'>,
  logger: Logger,
) => Worker;

export interface ServiceOverrides {
  emailDispatcher?: EmailDispatcher;
  googleVerifier?: GoogleTokenVerifier;
  logger?: Logger;
  /** Replaces the Cloudinary client (tests). */
  media?: MediaService;
  /** Reservation expiry scheduling (BullMQ in the API when Redis is up). */
  expiryScheduler?: ExpiryScheduler;
  /** Replaces the Razorpay client (tests). `null` disables payments. */
  paymentGateway?: PaymentGateway | null;
  /** Replaces the AI provider (tests). `null` disables AI. */
  aiProvider?: AiProvider | null;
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

  const media = overrides.media ?? new MediaService(config.media);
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
  const venues = new VenuesService(audit);
  const events = new EventsService(categories, media, audit, venues);
  const mediaCleanup = new MediaCleanupService(media, logger.child({ component: 'media-cleanup' }));
  const eventMedia = new EventMediaService(events, media, mediaCleanup, audit);
  const tickets = new TicketsService(events, audit);
  const maintenanceTasks: MaintenanceTask[] = [
    {
      // Sales windows open and close with time: keep discovery's pricing summary fresh.
      name: 'event-pricing-refresh',
      intervalMs: 5 * 60_000,
      run: (now) => tickets.refreshPublishedPricing(now),
    },
  ];
  const publicEvents = new PublicEventsService(media);
  const marketplace = new MarketplaceService(publicEvents, audit);
  const eventSearch = new EventSearchService(publicEvents, categories, events, tickets);
  const wishlist = new WishlistService(publicEvents);
  const dashboard = new DashboardService(wishlist);
  const reservations = new ReservationsService(
    config.commerce,
    tickets,
    publicEvents,
    overrides.expiryScheduler ?? new SweepOnlyScheduler(),
    logger.child({ component: 'reservations' }),
    events,
  );
  const coupons = new CouponsService(audit);
  const bookings = new BookingsService(
    config.commerce,
    reservations,
    coupons,
    audit,
    logger.child({ component: 'bookings' }),
    dashboard,
  );
  const outbox = new OutboxService(logger.child({ component: 'outbox' }));
  bookings.setOutbox(outbox);
  const notifications = new NotificationsService(audit);
  registerCommerceNotifications(outbox, email, config.clientUrl, notifications);
  const gateway =
    overrides.paymentGateway !== undefined
      ? overrides.paymentGateway
      : config.payments.razorpay
        ? new HttpRazorpayGateway(
            config.payments.razorpay.keyId,
            config.payments.razorpay.keySecret,
          )
        : null;
  const payments = new PaymentsService(
    config.payments,
    gateway,
    bookings,
    outbox,
    audit,
    logger.child({ component: 'payments' }),
  );
  const refunds = new RefundsService(
    payments,
    coupons,
    outbox,
    audit,
    logger.child({ component: 'refunds' }),
    events,
    bookings,
  );
  const issuedTickets = new IssuedTicketsService(
    config.tickets,
    outbox,
    audit,
    logger.child({ component: 'issued-tickets' }),
    bookings,
    events,
  );
  const checkin = new CheckinService(audit);
  const studio = new StudioService();
  const finance = new FinanceService(config.finance);
  const reviews = new ReviewsService(notifications, audit);
  const analytics = new AnalyticsService(config.auth.tokenHashSecret);
  const marketing = new MarketingService(
    email,
    outbox,
    notifications,
    audit,
    logger.child({ component: 'marketing' }),
    config.clientUrl,
    config.auth.tokenHashSecret,
  );
  const reports = new ReportsService(marketing);

  // --- Super admin & platform management (Module 24) ---
  const platformSettings = new PlatformSettingsService(audit);
  const plans = new PlansService(audit);
  const eventModeration = new EventModerationService(platformSettings, plans, audit, events);
  const admin = new AdminService(analytics, organizations, plans, sessions, audit);
  auth.setRegistrationGuard(async () => {
    if (!(await platformSettings.get()).registrationOpen) {
      throw new AppError({
        statusCode: 403,
        code: 'REGISTRATION_CLOSED',
        message: 'New sign-ups are paused right now. Please try again later.',
      });
    }
  });
  team.setInviteGuard((organizationId) =>
    plans.assertWithinLimit(organizationId, 'maxTeamMembers'),
  );
  marketing.setSendGuard(async (organizationId) => {
    await platformSettings.assertFeature('campaigns', 'Email campaigns');
    await plans.assertWithinLimit(organizationId, 'maxCampaignsPerMonth');
  });
  reviews.setWriteGuard(() => platformSettings.assertFeature('reviews', 'Reviews'));
  reviews.setModerationMode(async () => (await platformSettings.get()).reviewModeration);
  analytics.setEnabled(() => platformSettings.feature('analyticsTracking'));
  // --- AI (Module 25): provider isolated behind AiProvider; null = not configured ---
  const aiProvider =
    overrides.aiProvider !== undefined
      ? overrides.aiProvider
      : config.ai.provider
        ? new AnthropicProvider(
            config.ai.provider.apiKey,
            config.ai.provider.model,
            config.ai.timeoutMs,
            config.ai.provider.baseUrl,
          )
        : null;
  const ai = new AiService(config.ai, aiProvider, logger.child({ component: 'ai' }));
  const aiFeatures = new AiFeaturesService(ai, analytics, finance, marketing, config.supportEmail);
  const recommendations = new RecommendationsService(publicEvents);

  maintenanceTasks.push({
    // Ends trials and flags lapsed periods (no automatic charging exists).
    name: 'subscription-sweep',
    intervalMs: 60 * 60_000,
    run: (now) => plans.sweep(now),
  });
  if (config.tickets.derivedSecret && !config.isProduction) {
    logger.warn('TICKET_QR_SECRET is not set: QR credentials use a development-only derived key');
  }
  maintenanceTasks.push(
    {
      name: 'refund-reconcile',
      intervalMs: 2 * 60_000,
      run: (now) => refunds.reconcile(now),
    },
    {
      // Resumes event-cancellation work (refunds, notifications) after crashes.
      name: 'event-cancellation-sweep',
      intervalMs: 10 * 60_000,
      run: (now) => refunds.sweepCancelledEvents(now),
    },
    {
      // After-commit side effects (emails, refunds); retried with backoff.
      name: 'outbox-dispatch',
      intervalMs: 15_000,
      run: (now) => outbox.dispatchDue(now),
    },
    {
      // Missing / delayed webhooks, uncertain provider responses.
      name: 'payment-reconcile',
      intervalMs: 2 * 60_000,
      run: (now) => payments.reconcile(now),
    },
    {
      // Backfills tickets for confirmed bookings and voids tickets of cancelled events.
      name: 'ticket-issuance-sweep',
      intervalMs: 5 * 60_000,
      run: (now) => issuedTickets.sweep(now),
    },
    {
      name: 'booking-expiry',
      intervalMs: 60_000,
      run: (now) => bookings.expireOverdue(now),
    },
    {
      // Recovery path for missed / lost expiry jobs; expiry is idempotent.
      name: 'reservation-expiry',
      intervalMs: 30_000,
      run: (now) => reservations.sweepExpired(now),
    },
    {
      name: 'reservation-reconcile',
      intervalMs: 5 * 60_000,
      run: () => reservations.reconcile(),
    },
  );

  return {
    logger,
    media,
    accounts,
    organizations,
    team,
    roles,
    categories,
    events,
    eventMedia,
    venues,
    mediaCleanup,
    tickets,
    publicEvents,
    marketplace,
    eventSearch,
    wishlist,
    dashboard,
    reservations,
    coupons,
    bookings,
    outbox,
    payments,
    refunds,
    issuedTickets,
    checkin,
    studio,
    finance,
    notifications,
    reviews,
    analytics,
    marketing,
    reports,
    platformSettings,
    plans,
    eventModeration,
    admin,
    ai,
    aiFeatures,
    recommendations,
    maintenanceTasks,
    workers: [
      (redis, workerLogger) =>
        createReservationExpiryWorker(
          redis,
          (groupId) => reservations.expireGroup(groupId),
          workerLogger,
        ),
    ],
    audit,
    email,
    sessions,
    verificationTokens,
    auth,
    authenticate: createAuthenticate(sessions),
  };
}
