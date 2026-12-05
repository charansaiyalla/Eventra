import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

/** Placeholder shaped like the content that is loading. Hidden from assistive tech. */
export function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      aria-hidden
      className={cn('animate-pulse rounded-control bg-white/6', className)}
      {...props}
    />
  );
}
