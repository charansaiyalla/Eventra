import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

/** Shared look for text-like controls (input, textarea, select trigger). */
export const fieldClasses =
  'w-full rounded-control border border-input bg-surface-raised/60 px-3.5 text-sm text-foreground placeholder:text-muted/70 transition-colors hover:border-border-strong focus-visible:border-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50 aria-invalid:border-danger/70 aria-invalid:focus-visible:ring-danger/40';

export function Input({ className, type = 'text', ...props }: ComponentProps<'input'>) {
  return <input type={type} className={cn(fieldClasses, 'h-10', className)} {...props} />;
}
