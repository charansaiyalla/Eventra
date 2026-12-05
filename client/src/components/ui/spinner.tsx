import { LoaderCircle } from 'lucide-react';
import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

interface SpinnerProps extends ComponentProps<'span'> {
  /** Announced to screen readers. Omit when a parent already describes the busy state. */
  label?: string;
  size?: 'sm' | 'md' | 'lg';
}

const sizes = { sm: 'size-4', md: 'size-5', lg: 'size-8' } as const;

export function Spinner({ label, size = 'md', className, ...props }: SpinnerProps) {
  return (
    <span
      role={label ? 'status' : undefined}
      aria-label={label}
      className={cn('inline-flex items-center justify-center', className)}
      {...props}
    >
      <LoaderCircle className={cn('animate-spin', sizes[size])} aria-hidden />
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}
