import { createBrowserRouter } from 'react-router';

import { RouteErrorBoundary } from '@/components/RouteErrorBoundary';
import { NotFoundPage } from '@/features/system/NotFoundPage';
import { StarterPage } from '@/features/system/StarterPage';
import { RootLayout } from '@/layouts/RootLayout';

export const router = createBrowserRouter([
  {
    path: '/',
    element: <RootLayout />,
    errorElement: <RouteErrorBoundary />,
    children: [
      { index: true, element: <StarterPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
