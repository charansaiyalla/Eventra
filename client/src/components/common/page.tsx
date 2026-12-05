import type { ComponentProps, ReactNode } from 'react';

import { cn } from '@/lib/utils';

import { Breadcrumbs } from './Breadcrumbs';

/** Constrains page width and applies the standard horizontal gutter. */
export function PageContainer({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('container-page py-8 sm:py-10', className)} {...props} />;
}

interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({ title, description, eyebrow, actions, className }: PageHeaderProps) {
  return (
    <header className={cn('mb-8 grid gap-4', className)}>
      <Breadcrumbs />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-2">
          {eyebrow && <p className="eyebrow">{eyebrow}</p>}
          <h1 className="text-h2">{title}</h1>
          {description && <p className="max-w-2xl text-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </header>
  );
}
