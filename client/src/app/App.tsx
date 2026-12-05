import { useEffect } from 'react';
import { RouterProvider } from 'react-router';

import { installAuthBridge, restoreSession } from '@/features/auth/session';

import { Providers } from './providers';
import { router } from './router';

installAuthBridge();

export function App() {
  useEffect(() => {
    // Restore the session from the HTTP-only refresh cookie once per page load.
    void restoreSession();
  }, []);

  return (
    <Providers>
      <RouterProvider router={router} />
    </Providers>
  );
}
