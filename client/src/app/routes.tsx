import { Navigate, type RouteObject } from 'react-router';

import { PageLoader } from '@/components/feedback/states';
import { RouteErrorBoundary } from '@/components/feedback/RouteErrorBoundary';
import { RequireAuth, RequireGuest, RequirePlatformAdmin } from '@/features/auth/guards';
import { NotFoundPage } from '@/features/system/NotFoundPage';
import { PublicLayout } from '@/layouts/PublicLayout';
import type { RouteHandle } from '@/types/route';

/*
 * Route groups. Pages and the auth/app layouts are lazy-loaded so a public
 * visitor only downloads the public shell. Guards added to these groups are UX only:
 * the API authorizes every request.
 */

const handle = (value: RouteHandle) => value;

const publicRoutes: RouteObject[] = [
  {
    index: true,
    handle: handle({ title: 'Discover live events' }),
    lazy: async () => ({ Component: (await import('@/features/home/HomePage')).HomePage }),
  },
  {
    path: 'events',
    handle: handle({
      title: 'Explore events',
      description:
        'Search upcoming events by city, category, date and price, and book tickets on Eventra.',
    }),
    lazy: async () => ({
      Component: (await import('@/features/marketplace/pages/SearchPage')).SearchPage,
    }),
  },
  {
    path: 'help',
    handle: handle({
      title: 'Help',
      description: 'Answers about bookings, tickets, refunds and organizing events on Eventra.',
    }),
    lazy: async () => ({ Component: (await import('@/features/ai/pages/HelpPage')).HelpPage }),
  },
  {
    path: 'unsubscribe',
    handle: handle({ title: 'Unsubscribe', noindex: true }),
    lazy: async () => ({
      Component: (await import('@/features/engagement/pages/UnsubscribePage')).UnsubscribePage,
    }),
  },
  {
    path: 'events/:slug',
    handle: handle({ title: 'Event', seo: 'page' }),
    lazy: async () => ({
      Component: (await import('@/features/marketplace/pages/PublicEventPage')).PublicEventPage,
    }),
  },
  {
    path: 'organizers/:slug',
    handle: handle({ title: 'Organizer', seo: 'page' }),
    lazy: async () => ({
      Component: (await import('@/features/marketplace/pages/OrganizerProfilePage'))
        .OrganizerProfilePage,
    }),
  },
  {
    path: 'categories',
    handle: handle({ title: 'Categories', description: 'Browse events on Eventra by category.' }),
    lazy: async () => ({
      Component: (await import('@/features/marketplace/pages/BrowsePages')).CategoriesPage,
    }),
  },
  {
    path: 'cities',
    handle: handle({ title: 'Cities', description: 'Find events in your city on Eventra.' }),
    lazy: async () => ({
      Component: (await import('@/features/marketplace/pages/BrowsePages')).CitiesPage,
    }),
  },
  ...(import.meta.env.DEV
    ? [
        {
          path: 'design-system',
          handle: handle({ title: 'Design system' }),
          lazy: async () => ({
            Component: (await import('@/features/system/DesignSystemPage')).DesignSystemPage,
          }),
        },
      ]
    : []),
];

const authPage = (
  title: string,
  load: () => Promise<{ Component: React.ComponentType }>,
): RouteObject => ({
  handle: handle({ title }),
  lazy: load,
});

const authRoutes: RouteObject[] = [
  {
    // Sign-in and sign-up forms make no sense when already signed in.
    element: <RequireGuest />,
    children: [
      {
        path: '/login',
        ...authPage('Sign in', async () => ({
          Component: (await import('@/features/auth/pages/LoginPage')).LoginPage,
        })),
      },
      {
        path: '/register',
        ...authPage('Create account', async () => ({
          Component: (await import('@/features/auth/pages/RegisterPage')).RegisterPage,
        })),
      },
      {
        path: '/forgot-password',
        ...authPage('Reset password', async () => ({
          Component: (await import('@/features/auth/pages/ForgotPasswordPage')).ForgotPasswordPage,
        })),
      },
    ],
  },
  {
    path: '/check-email',
    ...authPage('Check your email', async () => ({
      Component: (await import('@/features/auth/pages/CheckEmailPage')).CheckEmailPage,
    })),
  },
  {
    path: '/verify-email',
    ...authPage('Verify email', async () => ({
      Component: (await import('@/features/auth/pages/VerifyEmailPage')).VerifyEmailPage,
    })),
  },
  {
    path: '/confirm-email',
    ...authPage('Confirm new email', async () => ({
      Component: (await import('@/features/account/pages/ConfirmEmailChangePage'))
        .ConfirmEmailChangePage,
    })),
  },
  {
    path: '/invitations/accept',
    ...authPage('Team invitation', async () => ({
      Component: (await import('@/features/team/pages/AcceptInvitationPage')).AcceptInvitationPage,
    })),
  },
  {
    path: '/reset-password',
    ...authPage('Choose a new password', async () => ({
      Component: (await import('@/features/auth/pages/ResetPasswordPage')).ResetPasswordPage,
    })),
  },
];

const settings = (
  path: string,
  title: string,
  load: () => Promise<{ Component: React.ComponentType }>,
): RouteObject => ({
  path,
  handle: handle({ title, breadcrumb: title }),
  lazy: load,
});

const customerRoutes: RouteObject[] = [
  {
    index: true,
    handle: handle({ title: 'My account', breadcrumb: 'My account' }),
    lazy: async () => ({
      Component: (await import('@/features/customer/pages/CustomerDashboardPage'))
        .CustomerDashboardPage,
    }),
  },
  {
    path: 'bookings',
    handle: handle({ title: 'Bookings', breadcrumb: 'Bookings' }),
    lazy: async () => ({
      Component: (await import('@/features/customer/pages/BookingsPage')).BookingsPage,
    }),
  },
  {
    path: 'bookings/:bookingId',
    handle: handle({ title: 'Booking', breadcrumb: 'Booking' }),
    lazy: async () => ({
      Component: (await import('@/features/checkout/pages/BookingDetailRoute')).BookingDetailRoute,
    }),
  },
  {
    path: 'tickets',
    handle: handle({ title: 'My tickets', breadcrumb: 'Tickets' }),
    lazy: async () => ({
      Component: (await import('@/features/my-tickets/pages/MyTicketsPage')).MyTicketsPage,
    }),
  },
  {
    path: 'tickets/:ticketRef',
    handle: handle({ title: 'Ticket', breadcrumb: 'Ticket' }),
    lazy: async () => ({
      Component: (await import('@/features/my-tickets/pages/TicketDetailPage')).TicketDetailPage,
    }),
  },
  {
    path: 'notifications',
    handle: handle({ title: 'Notifications', breadcrumb: 'Notifications' }),
    lazy: async () => ({
      Component: (await import('@/features/engagement/pages/NotificationsPage')).NotificationsPage,
    }),
  },
  {
    path: 'wishlist',
    handle: handle({ title: 'Wishlist', breadcrumb: 'Wishlist' }),
    lazy: async () => ({
      Component: (await import('@/features/customer/pages/WishlistPage')).WishlistPage,
    }),
  },
  {
    path: 'profile',
    handle: handle({ breadcrumb: 'Profile' }),
    children: [
      {
        index: true,
        handle: handle({ title: 'Profile' }),
        lazy: async () => ({
          Component: (await import('@/features/account/pages/ProfilePage')).ProfilePage,
        }),
      },
      {
        path: 'edit',
        handle: handle({ title: 'Edit profile', breadcrumb: 'Edit' }),
        lazy: async () => ({
          Component: (await import('@/features/account/pages/EditProfilePage')).EditProfilePage,
        }),
      },
    ],
  },
  {
    path: 'settings',
    handle: handle({ breadcrumb: 'Settings' }),
    lazy: async () => ({
      Component: (await import('@/features/account/settings/SettingsLayout')).SettingsLayout,
    }),
    children: [
      { index: true, element: <Navigate to="personal" replace /> },
      settings('personal', 'Personal', async () => ({
        Component: (await import('@/features/account/settings/PersonalSettings')).PersonalSettings,
      })),
      settings('security', 'Security', async () => ({
        Component: (await import('@/features/account/settings/SecuritySettings')).SecuritySettings,
      })),
      settings('sessions', 'Sessions', async () => ({
        Component: (await import('@/features/account/settings/SessionsSettings')).SessionsSettings,
      })),
      settings('notifications', 'Notifications', async () => ({
        Component: (await import('@/features/engagement/pages/NotificationSettings'))
          .NotificationSettings,
      })),
      settings('account', 'Account', async () => ({
        Component: (await import('@/features/account/settings/AccountSettings')).AccountSettings,
      })),
    ],
  },
];

const orgPage = (
  load: () => Promise<{ Component: React.ComponentType }>,
  title: string,
  breadcrumb?: string,
) => ({
  handle: handle({ title, breadcrumb }),
  lazy: load,
});

const organizerRoutes: RouteObject[] = [
  {
    index: true,
    ...orgPage(
      async () => ({
        Component: (await import('@/features/organizations/pages/OrganizerIndexPage'))
          .OrganizerIndexPage,
      }),
      'Organizer',
    ),
  },
  {
    path: 'new',
    ...orgPage(
      async () => ({
        Component: (await import('@/features/organizations/pages/CreateOrganizationPage'))
          .CreateOrganizationPage,
      }),
      'Create organization',
      'New organization',
    ),
  },
  {
    path: ':organizationId',
    lazy: async () => ({
      Component: (await import('@/features/organizations/pages/OrganizationScope'))
        .OrganizationScope,
    }),
    children: [
      {
        index: true,
        ...orgPage(
          async () => ({
            Component: (await import('@/features/organizations/pages/OrganizationOverviewPage'))
              .OrganizationOverviewPage,
          }),
          'Organization',
        ),
      },
      {
        path: 'edit',
        ...orgPage(
          async () => ({
            Component: (await import('@/features/organizations/pages/EditOrganizationPage'))
              .EditOrganizationPage,
          }),
          'Edit organization',
          'Edit',
        ),
      },
      {
        path: 'settings',
        ...orgPage(
          async () => ({
            Component: (await import('@/features/organizations/pages/OrganizationSettingsPage'))
              .OrganizationSettingsPage,
          }),
          'Organization settings',
          'Settings',
        ),
      },
      {
        path: 'verification',
        ...orgPage(
          async () => ({
            Component: (await import('@/features/organizations/pages/VerificationPage'))
              .VerificationPage,
          }),
          'Verification',
          'Verification',
        ),
      },
      {
        path: 'events',
        handle: handle({ breadcrumb: 'Events' }),
        children: [
          {
            index: true,
            ...orgPage(
              async () => ({
                Component: (await import('@/features/events/pages/EventsListPage')).EventsListPage,
              }),
              'Events',
            ),
          },
          {
            path: 'new',
            ...orgPage(
              async () => ({
                Component: (await import('@/features/events/pages/EventEditorPage'))
                  .EventEditorPage,
              }),
              'Create event',
              'New',
            ),
          },
          {
            path: ':eventId',
            handle: handle({ breadcrumb: 'Event' }),
            children: [
              {
                index: true,
                ...orgPage(
                  async () => ({
                    Component: (await import('@/features/events/pages/EventDetailPage'))
                      .EventDetailPage,
                  }),
                  'Event',
                ),
              },
              {
                path: 'edit',
                ...orgPage(
                  async () => ({
                    Component: (await import('@/features/events/pages/EventEditorPage'))
                      .EventEditorPage,
                  }),
                  'Edit event',
                  'Edit',
                ),
              },
              {
                path: 'check-in',
                ...orgPage(
                  async () => ({
                    Component: (await import('@/features/checkin/pages/CheckinScannerPage'))
                      .CheckinScannerPage,
                  }),
                  'Check-in',
                  'Check-in',
                ),
              },
              {
                path: 'attendees',
                ...orgPage(
                  async () => ({
                    Component: (await import('@/features/checkin/pages/AttendeesPage'))
                      .AttendeesPage,
                  }),
                  'Attendees',
                  'Attendees',
                ),
              },
            ],
          },
        ],
      },
      {
        path: 'dashboard',
        ...orgPage(
          async () => ({
            Component: (await import('@/features/studio/pages/StudioDashboardPage'))
              .StudioDashboardPage,
          }),
          'Dashboard',
          'Dashboard',
        ),
      },
      {
        path: 'bookings',
        handle: handle({ breadcrumb: 'Bookings' }),
        children: [
          {
            index: true,
            ...orgPage(
              async () => ({
                Component: (await import('@/features/studio/pages/StudioBookingsPage'))
                  .StudioBookingsPage,
              }),
              'Bookings',
            ),
          },
          {
            path: ':bookingId',
            ...orgPage(
              async () => ({
                Component: (await import('@/features/studio/pages/StudioBookingDetailPage'))
                  .StudioBookingDetailPage,
              }),
              'Booking',
              'Booking',
            ),
          },
        ],
      },
      {
        path: 'analytics',
        ...orgPage(
          async () => ({
            Component: (await import('@/features/engagement/pages/AnalyticsPage')).AnalyticsPage,
          }),
          'Analytics',
          'Analytics',
        ),
      },
      {
        path: 'marketing',
        ...orgPage(
          async () => ({
            Component: (await import('@/features/engagement/pages/MarketingPage')).MarketingPage,
          }),
          'Marketing',
          'Marketing',
        ),
      },
      {
        path: 'reports',
        ...orgPage(
          async () => ({
            Component: (await import('@/features/engagement/pages/ReportsPage')).ReportsPage,
          }),
          'Reports',
          'Reports',
        ),
      },
      {
        path: 'finance',
        ...orgPage(
          async () => ({
            Component: (await import('@/features/studio/pages/FinancePage')).FinancePage,
          }),
          'Finance',
          'Finance',
        ),
      },
      {
        path: 'check-in',
        ...orgPage(
          async () => ({
            Component: (await import('@/features/studio/pages/CheckinOverviewPage'))
              .CheckinStudioPage,
          }),
          'Check-in',
          'Check-in',
        ),
      },
      {
        path: 'attendees',
        ...orgPage(
          async () => ({
            Component: (await import('@/features/studio/pages/CheckinOverviewPage'))
              .AttendeesStudioPage,
          }),
          'Attendees',
          'Attendees',
        ),
      },
      {
        path: 'refunds',
        ...orgPage(
          async () => ({ Component: (await import('@/features/refunds/RefundsPage')).RefundsPage }),
          'Refunds',
          'Refunds',
        ),
      },
      {
        path: 'coupons',
        ...orgPage(
          async () => ({ Component: (await import('@/features/coupons/CouponsPage')).CouponsPage }),
          'Coupons',
          'Coupons',
        ),
      },
      {
        path: 'venues',
        ...orgPage(
          async () => ({
            Component: (await import('@/features/venues/pages/VenuesPage')).VenuesPage,
          }),
          'Venues',
          'Venues',
        ),
      },
      {
        path: 'team',
        handle: handle({ breadcrumb: 'Team' }),
        children: [
          {
            index: true,
            ...orgPage(
              async () => ({
                Component: (await import('@/features/team/pages/TeamPage')).TeamPage,
              }),
              'Team',
            ),
          },
          {
            path: 'roles',
            ...orgPage(
              async () => ({
                Component: (await import('@/features/team/pages/RolesPage')).RolesPage,
              }),
              'Roles',
              'Roles',
            ),
          },
          {
            path: 'members/:membershipId',
            ...orgPage(
              async () => ({
                Component: (await import('@/features/team/pages/MemberDetailPage'))
                  .MemberDetailPage,
              }),
              'Team member',
              'Member',
            ),
          },
        ],
      },
    ],
  },
];

const adminRoutes: RouteObject[] = [
  {
    index: true,
    handle: handle({ title: 'Super Admin', breadcrumb: 'Admin' }),
    lazy: async () => ({
      Component: (await import('@/features/admin/pages/AdminDashboardPage')).AdminDashboardPage,
    }),
  },
  {
    path: 'users',
    handle: handle({ title: 'Users', breadcrumb: 'Users' }),
    lazy: async () => ({
      Component: (await import('@/features/admin/pages/AdminUsersPage')).AdminUsersPage,
    }),
  },
  {
    path: 'organizations',
    handle: handle({ title: 'Organizations', breadcrumb: 'Organizations' }),
    lazy: async () => ({
      Component: (await import('@/features/admin/pages/AdminOrganizationsPage'))
        .AdminOrganizationsPage,
    }),
  },
  {
    path: 'moderation',
    handle: handle({ title: 'Event moderation', breadcrumb: 'Moderation' }),
    lazy: async () => ({
      Component: (await import('@/features/admin/pages/AdminModerationPage')).AdminModerationPage,
    }),
  },
  {
    path: 'reviews',
    handle: handle({ title: 'Reviews', breadcrumb: 'Reviews' }),
    lazy: async () => ({
      Component: (await import('@/features/admin/pages/AdminReviewsPage')).AdminReviewsPage,
    }),
  },
  {
    path: 'oversight',
    handle: handle({ title: 'Oversight', breadcrumb: 'Oversight' }),
    lazy: async () => ({
      Component: (await import('@/features/admin/pages/AdminOversightPage')).AdminOversightPage,
    }),
  },
  {
    path: 'plans',
    handle: handle({ title: 'Plans', breadcrumb: 'Plans' }),
    lazy: async () => ({
      Component: (await import('@/features/admin/pages/AdminPlansPage')).AdminPlansPage,
    }),
  },
  {
    path: 'settings',
    handle: handle({ title: 'Platform settings', breadcrumb: 'Settings' }),
    lazy: async () => ({
      Component: (await import('@/features/admin/pages/AdminSettingsPage')).AdminSettingsPage,
    }),
  },
  {
    path: 'ai-usage',
    handle: handle({ title: 'AI usage', breadcrumb: 'AI usage' }),
    lazy: async () => ({
      Component: (await import('@/features/ai/pages/AdminAiUsagePage')).AdminAiUsagePage,
    }),
  },
  {
    path: 'audit-log',
    handle: handle({ title: 'Audit log', breadcrumb: 'Audit log' }),
    lazy: async () => ({
      Component: (await import('@/features/admin/pages/AdminAuditLogPage')).AdminAuditLogPage,
    }),
  },
  {
    path: 'categories',
    handle: handle({ title: 'Event categories', breadcrumb: 'Categories' }),
    lazy: async () => ({
      Component: (await import('@/features/admin/pages/AdminCategoriesPage')).AdminCategoriesPage,
    }),
  },
];

export const routes: RouteObject[] = [
  {
    errorElement: <RouteErrorBoundary />,
    hydrateFallbackElement: <PageLoader />,
    children: [
      { path: '/', element: <PublicLayout />, children: publicRoutes },
      {
        lazy: async () => ({ Component: (await import('@/layouts/AuthLayout')).AuthLayout }),
        children: authRoutes,
      },
      {
        element: <RequireAuth />,
        children: [
          {
            // Checkout keeps the public look but needs a signed-in customer.
            element: <PublicLayout />,
            children: [
              {
                path: '/checkout/:groupId',
                handle: handle({ title: 'Checkout' }),
                lazy: async () => ({
                  Component: (await import('@/features/checkout/pages/CheckoutPage')).CheckoutPage,
                }),
              },
            ],
          },
          {
            path: '/account',
            lazy: async () => ({
              Component: (await import('@/layouts/area-layouts')).CustomerLayout,
            }),
            children: customerRoutes,
          },
          {
            path: '/organizer',
            lazy: async () => ({
              Component: (await import('@/layouts/area-layouts')).OrganizerLayout,
            }),
            children: organizerRoutes,
          },
          {
            element: <RequirePlatformAdmin />,
            children: [
              {
                path: '/admin',
                lazy: async () => ({
                  Component: (await import('@/layouts/area-layouts')).AdminLayout,
                }),
                children: adminRoutes,
              },
            ],
          },
        ],
      },
      {
        element: <PublicLayout />,
        children: [
          { path: '*', handle: handle({ title: 'Not found' }), element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
