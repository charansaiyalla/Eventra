import {
  createAdminAiRouter,
  createCustomerAiRouter,
  createOrganizerAiRouter,
} from '../modules/ai/ai.routes.js';
import {
  createAdminRouter,
  createOrganizerPlatformRouter,
  createPlatformRouter,
} from '../modules/admin/admin.routes.js';
import { createMaintenanceGuard } from '../modules/admin/platform-settings.js';
import {
  createAnalyticsRouter,
  createOrganizerAnalyticsRouter,
} from '../modules/analytics/analytics.routes.js';
import {
  createMarketingRouter,
  createUnsubscribeRouter,
} from '../modules/marketing/marketing.routes.js';
import { createNotificationsRouter } from '../modules/notifications/notifications.routes.js';
import { createReportsRouter } from '../modules/reports/reports.routes.js';
import {
  createAdminReviewsRouter,
  createOrganizerReviewsRouter,
  createReviewsRouter,
} from '../modules/reviews/reviews.routes.js';
import { createStudioRouter } from '../modules/studio/studio.routes.js';
import { createCheckinRouter } from '../modules/checkin/checkin.routes.js';
import {
  createMyTicketsRouter,
  createOrganizerTicketsRouter,
} from '../modules/digital-tickets/digital-tickets.routes.js';
import { Router } from 'express';

import type { AppConfig } from '../config/app.config.js';
import type { AppLifecycle } from '../infrastructure/lifecycle/app-lifecycle.js';
import { createRateLimiter } from '../middleware/rate-limit.middleware.js';
import { createShutdownMiddleware } from '../middleware/shutdown.middleware.js';
import { createAuthRouter } from '../modules/auth/auth.routes.js';
import { createExamplesRouter } from '../modules/examples/examples.routes.js';
import { createHealthRouter } from '../modules/health/health.routes.js';
import {
  createAdminOrganizationsRouter,
  createOrganizationsRouter,
} from '../modules/organizations/organizations.routes.js';
import { createInvitationsRouter, createTeamRouter } from '../modules/organizations/team.routes.js';
import { createEventMediaRouter } from '../modules/events/event-media.routes.js';
import { createEventsRouter } from '../modules/events/events.routes.js';
import {
  createAdminEventsRouter,
  createMarketplaceRouter,
} from '../modules/marketplace/marketplace.routes.js';
import {
  createOrganizersRouter,
  createPublicEventsRouter,
} from '../modules/marketplace/public-events.routes.js';
import { createSitemapRouter } from '../modules/marketplace/sitemap.routes.js';
import {
  createBookingsRouter,
  createCouponsRouter,
  createEventBookingsRouter,
} from '../modules/bookings/bookings.routes.js';
import { createCustomerRouter } from '../modules/customers/customers.routes.js';
import { createPaymentsRouter } from '../modules/payments/payments.routes.js';
import {
  createCustomerRefundsRouter,
  createOrganizerRefundsRouter,
} from '../modules/refunds/refunds.routes.js';
import { createReservationsRouter } from '../modules/reservations/reservations.routes.js';
import { createTicketsRouter } from '../modules/tickets/tickets.routes.js';
import { createVenuesRouter } from '../modules/venues/venues.routes.js';
import {
  createAdminCategoriesRouter,
  createCategoriesRouter,
} from '../modules/catalog/categories.routes.js';
import { createUsersRouter } from '../modules/users/users.routes.js';
import type { Services } from '../services.js';

interface ApiRouterDeps {
  config: AppConfig;
  lifecycle: AppLifecycle;
  services: Services;
}

/**
 * Central registry for everything under `/api/v1`. New modules register their
 * router here, below the rate limiter.
 */
export function createApiRouter({ config, lifecycle, services }: ApiRouterDeps): Router {
  const router = Router();
  // Maintenance mode (Module 24) refuses writes before any feature router runs.
  router.use(createMaintenanceGuard(services.platformSettings, config.apiPrefix));

  // Probes come first: never rate limited, and still answer during shutdown
  // (/ready then reports not_ready so traffic drains away).
  router.use(createHealthRouter({ config, lifecycle }));

  router.use(createShutdownMiddleware(lifecycle));
  router.use(createRateLimiter(config.rateLimit));

  if (config.enableExampleRoutes) {
    router.use('/examples', createExamplesRouter());
  }

  router.use(
    '/auth',
    createAuthRouter({
      config,
      auth: services.auth,
      sessions: services.sessions,
      authenticate: services.authenticate,
    }),
  );
  // Customer area (before the generic users router so these paths match first).
  router.use(
    '/users/me',
    createCustomerRouter({
      wishlist: services.wishlist,
      dashboard: services.dashboard,
      authenticate: services.authenticate,
    }),
  );
  router.use(
    '/users',
    createUsersRouter({
      config,
      auth: services.auth,
      accounts: services.accounts,
      authenticate: services.authenticate,
    }),
  );
  const teamDeps = {
    config,
    team: services.team,
    roles: services.roles,
    authenticate: services.authenticate,
  };
  router.use('/invitations', createInvitationsRouter(teamDeps));
  router.use(
    '/organizations',
    createOrganizationsRouter({
      organizations: services.organizations,
      authenticate: services.authenticate,
    }),
  );
  // After the organizations router, so its public routes (e.g. /public/:slug)
  // match first; unmatched /organizations/:organizationId/* paths fall through here.
  router.use(
    '/organizations/:organizationId/events/:eventId/tickets',
    services.authenticate,
    createTicketsRouter({ tickets: services.tickets }),
  );
  router.use(
    '/organizations/:organizationId/events/:eventId/checkin',
    services.authenticate,
    createCheckinRouter({
      checkin: services.checkin,
      rateLimitsEnabled: config.auth.rateLimitsEnabled,
    }),
  );
  router.use(
    '/organizations/:organizationId/events/:eventId/media',
    services.authenticate,
    createEventMediaRouter({ media: services.eventMedia }),
  );
  router.use(
    '/organizations/:organizationId/venues',
    services.authenticate,
    createVenuesRouter({ venues: services.venues }),
  );
  router.use(
    '/organizations/:organizationId/events',
    services.authenticate,
    createEventsRouter({ events: services.events }),
  );
  router.use('/organizations/:organizationId', services.authenticate, createTeamRouter(teamDeps));
  router.use(
    '/organizations/:organizationId/ai',
    services.authenticate,
    createOrganizerAiRouter({
      features: services.aiFeatures,
      ai: services.ai,
      rateLimitsEnabled: config.auth.rateLimitsEnabled,
    }),
  );
  router.use(
    createCustomerAiRouter({
      features: services.aiFeatures,
      recommendations: services.recommendations,
      ai: services.ai,
      authenticate: services.authenticate,
      rateLimitsEnabled: config.auth.rateLimitsEnabled,
    }),
  );
  router.use(
    '/admin/ai-usage',
    createAdminAiRouter({ ai: services.ai, authenticate: services.authenticate }),
  );
  router.use(
    createPlatformRouter({
      settings: services.platformSettings,
      moderation: services.eventModeration,
      authenticate: services.authenticate,
      rateLimitsEnabled: config.auth.rateLimitsEnabled,
    }),
  );
  router.use(
    '/organizations/:organizationId',
    services.authenticate,
    createOrganizerPlatformRouter({ moderation: services.eventModeration, plans: services.plans }),
  );
  router.use(
    '/admin',
    createAdminRouter({
      admin: services.admin,
      moderation: services.eventModeration,
      plans: services.plans,
      settings: services.platformSettings,
      authenticate: services.authenticate,
    }),
  );
  // Before the public events router: owns /events/:slug/reviews and /events/:slug/views.
  router.use(
    createReviewsRouter({
      reviews: services.reviews,
      authenticate: services.authenticate,
      rateLimitsEnabled: config.auth.rateLimitsEnabled,
    }),
  );
  router.use(
    createAnalyticsRouter({
      analytics: services.analytics,
      rateLimitsEnabled: config.auth.rateLimitsEnabled,
    }),
  );
  router.use(
    '/notifications',
    createNotificationsRouter({
      notifications: services.notifications,
      authenticate: services.authenticate,
    }),
  );
  router.use(
    '/marketing',
    createUnsubscribeRouter({
      marketing: services.marketing,
      rateLimitsEnabled: config.auth.rateLimitsEnabled,
    }),
  );
  router.use(
    '/organizations/:organizationId/marketing',
    services.authenticate,
    createMarketingRouter({ marketing: services.marketing }),
  );
  router.use(
    '/organizations/:organizationId/reports',
    services.authenticate,
    createReportsRouter({
      reports: services.reports,
      rateLimitsEnabled: config.auth.rateLimitsEnabled,
    }),
  );
  router.use(
    '/organizations/:organizationId',
    services.authenticate,
    createOrganizerAnalyticsRouter({ analytics: services.analytics }),
  );
  router.use(
    '/organizations/:organizationId',
    services.authenticate,
    createOrganizerReviewsRouter({ reviews: services.reviews }),
  );
  router.use(
    '/admin/reviews',
    createAdminReviewsRouter({ reviews: services.reviews, authenticate: services.authenticate }),
  );
  router.use('/categories', createCategoriesRouter({ categories: services.categories }));
  router.use('/events', createPublicEventsRouter({ search: services.eventSearch }));
  router.use(
    '/seo',
    createSitemapRouter({ publicEvents: services.publicEvents, clientUrl: config.clientUrl }),
  );
  const bookingRouters = createBookingsRouter({
    bookings: services.bookings,
    authenticate: services.authenticate,
    rateLimitsEnabled: config.auth.rateLimitsEnabled,
  });
  // Payments first: it owns /bookings/:id/payment-* and the public webhook.
  router.use(
    createPaymentsRouter({
      payments: services.payments,
      authenticate: services.authenticate,
      rateLimitsEnabled: config.auth.rateLimitsEnabled,
    }),
  );
  router.use(
    createCustomerRefundsRouter({
      refunds: services.refunds,
      authenticate: services.authenticate,
      rateLimitsEnabled: config.auth.rateLimitsEnabled,
    }),
  );
  router.use(
    '/organizations/:organizationId',
    services.authenticate,
    createOrganizerRefundsRouter({ refunds: services.refunds }),
  );
  router.use(
    '/organizations/:organizationId',
    services.authenticate,
    createStudioRouter({
      studio: services.studio,
      finance: services.finance,
      rateLimitsEnabled: config.auth.rateLimitsEnabled,
    }),
  );
  // Before the bookings router: it owns /bookings/:id/tickets*.
  router.use(
    createMyTicketsRouter({
      tickets: services.issuedTickets,
      authenticate: services.authenticate,
      rateLimitsEnabled: config.auth.rateLimitsEnabled,
    }),
  );
  router.use(
    '/organizations/:organizationId',
    services.authenticate,
    createOrganizerTicketsRouter({ tickets: services.issuedTickets }),
  );
  router.use('/checkout', bookingRouters.checkout);
  router.use('/bookings', bookingRouters.bookings);
  router.use(
    '/organizations/:organizationId/coupons',
    services.authenticate,
    createCouponsRouter({ coupons: services.coupons }),
  );
  router.use(
    '/organizations/:organizationId/events/:eventId/bookings',
    services.authenticate,
    createEventBookingsRouter({ bookings: services.bookings }),
  );
  router.use(
    '/reservations',
    createReservationsRouter({
      reservations: services.reservations,
      authenticate: services.authenticate,
      rateLimitsEnabled: config.auth.rateLimitsEnabled,
    }),
  );
  router.use('/organizers', createOrganizersRouter({ search: services.eventSearch }));
  router.use(
    '/marketplace',
    createMarketplaceRouter({ marketplace: services.marketplace, categories: services.categories }),
  );
  router.use(
    '/admin/events',
    createAdminEventsRouter({
      marketplace: services.marketplace,
      authenticate: services.authenticate,
    }),
  );
  router.use(
    '/admin/categories',
    createAdminCategoriesRouter({
      categories: services.categories,
      authenticate: services.authenticate,
    }),
  );
  router.use(
    '/admin/organizations',
    createAdminOrganizationsRouter({
      organizations: services.organizations,
      authenticate: services.authenticate,
    }),
  );

  return router;
}
