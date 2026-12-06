import type { LucideIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

/** A single headline number with a label (dashboards). */
export function StatTile({
  label,
  value,
  hint,
  icon: Icon,
  className,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: LucideIcon;
  className?: string;
}) {
  return (
    <div className={cn('rounded-card border border-border bg-surface p-4', className)}>
      <p className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted uppercase">
        {Icon && <Icon className="size-3.5" aria-hidden />}
        {label}
      </p>
      <p className="mt-1 font-heading text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}
