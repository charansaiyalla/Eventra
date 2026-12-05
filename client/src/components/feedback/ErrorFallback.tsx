import { TriangleAlert } from 'lucide-react';

import { Button } from '@/components/ui/button';

interface ErrorFallbackProps {
  title?: string;
  message?: string;
  onRetry?: () => void;
}

/** Full-screen fallback for errors that broke rendering. */
export function ErrorFallback({
  title = 'Something went wrong',
  message,
  onRetry,
}: ErrorFallbackProps) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-6">
      <div className="grid max-w-md justify-items-center gap-4 text-center">
        <span className="grid size-12 place-items-center rounded-full bg-danger-soft text-danger">
          <TriangleAlert className="size-5" aria-hidden />
        </span>
        <h1 className="text-h3">{title}</h1>
        <p className="text-sm text-muted">
          {message ?? 'An unexpected error occurred. Please try again.'}
        </p>
        <Button variant="primary" onClick={onRetry ?? (() => window.location.reload())}>
          Try again
        </Button>
      </div>
    </main>
  );
}
