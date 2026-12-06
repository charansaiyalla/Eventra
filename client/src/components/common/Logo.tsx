import { APP_NAME } from '@eventra/shared';
import { Link } from 'react-router';

import { cn } from '@/lib/utils';

export function Logo({ to = '/', className }: { to?: string; className?: string }) {
  return (
    <Link
      to={to}
      className={cn(
        'inline-flex items-center gap-2.5 font-heading text-lg font-semibold',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="grid size-8 place-items-center rounded-lg bg-accent text-sm font-bold text-accent-foreground"
      >
        E
      </span>
      <span className="tracking-tight">{APP_NAME}</span>
      <span className="sr-only"> home</span>
    </Link>
  );
}
