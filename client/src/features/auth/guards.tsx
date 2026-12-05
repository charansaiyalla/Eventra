import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router';

import { PageLoader } from '@/components/feedback/states';
import { useAuthStore } from '@/stores/auth-store';

import { safeRedirectPath } from './redirect';

/*
 * Route guards decide what to RENDER. They are not security: every API call
 * is authenticated and authorized by the server.
 */

/** Signed-in users only; others go to /login with a return path. */
export function RequireAuth() {
  const status = useAuthStore((state) => state.status);
  const location = useLocation();

  if (status === 'unknown') return <PageLoader label="Restoring your session" />;
  if (status === 'anonymous') {
    const next = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return <Outlet />;
}

/** Super Admin area: hides the UI from everyone else (the API enforces the real check). */
export function RequirePlatformAdmin() {
  const role = useAuthStore((state) => state.user?.platformRole);
  if (role !== 'super_admin') return <Navigate to="/account" replace />;
  return <Outlet />;
}

/** Sign-in/sign-up pages: already signed-in users continue where they were going. */
export function RequireGuest() {
  const status = useAuthStore((state) => state.status);
  const [params] = useSearchParams();

  if (status === 'unknown') return <PageLoader label="Restoring your session" />;
  if (status === 'authenticated')
    return <Navigate to={safeRedirectPath(params.get('next'))} replace />;
  return <Outlet />;
}
