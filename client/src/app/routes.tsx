import type { RouteObject } from 'react-router';

import { PageLoader } from '@/components/feedback/states';
import { RouteErrorBoundary } from '@/components/feedback/RouteErrorBoundary';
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

/** Filled by the authentication module. */
const authRoutes: RouteObject[] = [];

const customerRoutes: RouteObject[] = [
  {
    index: true,
    handle: handle({ title: 'My account', breadcrumb: 'My account' }),
    lazy: async () => ({
      Component: (await import('@/features/shell/area-pages')).CustomerHomePage,
    }),
  },
];

const organizerRoutes: RouteObject[] = [
  {
    index: true,
    handle: handle({ title: 'Organizer', breadcrumb: 'Organizer' }),
    lazy: async () => ({
      Component: (await import('@/features/shell/area-pages')).OrganizerHomePage,
    }),
  },
];

const adminRoutes: RouteObject[] = [
  {
    index: true,
    handle: handle({ title: 'Super Admin', breadcrumb: 'Admin' }),
    lazy: async () => ({ Component: (await import('@/features/shell/area-pages')).AdminHomePage }),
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
        path: '/account',
        lazy: async () => ({ Component: (await import('@/layouts/area-layouts')).CustomerLayout }),
        children: customerRoutes,
      },
      {
        path: '/organizer',
        lazy: async () => ({ Component: (await import('@/layouts/area-layouts')).OrganizerLayout }),
        children: organizerRoutes,
      },
      {
        path: '/admin',
        lazy: async () => ({ Component: (await import('@/layouts/area-layouts')).AdminLayout }),
        children: adminRoutes,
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
