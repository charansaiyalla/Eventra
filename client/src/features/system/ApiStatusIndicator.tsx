import { cn } from '@/lib/utils';

import { useApiHealth } from './api';

/** Small footer indicator proving the client can reach the API. */
export function ApiStatusIndicator() {
  const { isPending, isError } = useApiHealth();

  const label = isPending
    ? 'Checking service status'
    : isError
      ? 'Service unreachable'
      : 'All systems operational';

  return (
    <span className="inline-flex items-center gap-2 text-xs" role="status">
      <span
        aria-hidden
        className={cn(
          'size-2 rounded-full',
          isPending && 'animate-pulse bg-muted',
          isError && 'bg-danger',
          !isPending && !isError && 'bg-success',
        )}
      />
      {label}
    </span>
  );
}
