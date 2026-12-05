import { CircleAlert, Inbox, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { getErrorMessage } from '@/lib/api/api-error';
import { cn } from '@/lib/utils';

/** Shown while a lazy route chunk loads. */
export function PageLoader({ label = 'Loading page' }: { label?: string }) {
  return (
    <div className="flex min-h-[50vh] items-center justify-center text-muted">
      <Spinner size="lg" label={label} />
    </div>
  );
}

interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon: Icon = Inbox,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'grid justify-items-center gap-3 rounded-card border border-dashed border-border px-6 py-14 text-center',
        className,
      )}
    >
      <span className="grid size-12 place-items-center rounded-full bg-white/5 text-muted">
        <Icon className="size-5" aria-hidden />
      </span>
      <h3 className="text-base font-semibold">{title}</h3>
      {description && <p className="max-w-sm text-sm text-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

interface ErrorStateProps {
  error: unknown;
  title?: string;
  onRetry?: () => void;
  className?: string;
}

/** Inline error for a failed query, with an optional retry. */
export function ErrorState({
  error,
  title = 'Could not load this',
  onRetry,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        'grid justify-items-center gap-3 rounded-card border border-danger/20 bg-danger-soft/40 px-6 py-10 text-center',
        className,
      )}
    >
      <CircleAlert className="size-5 text-danger" aria-hidden />
      <h3 className="text-base font-semibold">{title}</h3>
      <p className="max-w-sm text-sm text-muted">{getErrorMessage(error)}</p>
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

interface InlineAlertProps {
  variant?: 'info' | 'success' | 'warning' | 'danger';
  title?: string;
  children: ReactNode;
  className?: string;
}

const alertStyles = {
  info: 'border-border bg-white/[0.03]',
  success: 'border-success/25 bg-success/8',
  warning: 'border-warning/25 bg-warning/8',
  danger: 'border-danger/25 bg-danger-soft',
} as const;

export function InlineAlert({ variant = 'info', title, children, className }: InlineAlertProps) {
  return (
    <div
      role={variant === 'danger' ? 'alert' : 'status'}
      className={cn('rounded-card border px-4 py-3 text-sm', alertStyles[variant], className)}
    >
      {title && <p className="mb-0.5 font-medium">{title}</p>}
      <div className="text-muted">{children}</div>
    </div>
  );
}
