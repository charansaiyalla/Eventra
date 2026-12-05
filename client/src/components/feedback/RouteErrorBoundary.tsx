import { isRouteErrorResponse, useRouteError } from 'react-router';

import { NotFoundPage } from '@/features/system/NotFoundPage';

import { ErrorFallback } from './ErrorFallback';

/** Rendered by React Router when a route throws while loading or rendering. */
export function RouteErrorBoundary() {
  const error = useRouteError();

  if (isRouteErrorResponse(error) && error.status === 404) {
    return <NotFoundPage />;
  }

  let message: string | undefined;
  if (isRouteErrorResponse(error)) {
    message = `${error.status} ${error.statusText}`;
  } else if (import.meta.env.DEV && error instanceof Error) {
    message = error.message;
  }

  return <ErrorFallback message={message} />;
}
