import { Slot } from 'radix-ui';
import { useId, type ReactElement, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

import { Label } from './label';

interface FormFieldProps {
  label: ReactNode;
  /** The single control (Input, Textarea, SelectTrigger, ...). It receives id and ARIA wiring. */
  children: ReactElement;
  description?: ReactNode;
  error?: string;
  required?: boolean;
  className?: string;
  /** Extra content beside the label (e.g. a "Forgot password?" link). */
  labelAside?: ReactNode;
}

/**
 * Label + control + help text + error, wired for assistive tech:
 * `id`/`htmlFor`, `aria-describedby`, `aria-invalid` and `aria-required`.
 * Works with React Hook Form: pass `error={errors.email?.message}`.
 */
export function FormField({
  label,
  children,
  description,
  error,
  required,
  className,
  labelAside,
}: FormFieldProps) {
  const id = useId();
  const descriptionId = description ? `${id}-description` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [descriptionId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={cn('grid gap-2', className)}>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={id}>
          {label}
          {required && (
            <span className="ml-0.5 text-accent" aria-hidden>
              *
            </span>
          )}
        </Label>
        {labelAside}
      </div>
      <Slot.Root
        id={id}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        aria-required={required || undefined}
      >
        {children}
      </Slot.Root>
      {description && !error && (
        <p id={descriptionId} className="text-xs text-muted">
          {description}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-xs font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
