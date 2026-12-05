interface ErrorFallbackProps {
  message?: string;
  onRetry?: () => void;
}

export function ErrorFallback({ message, onRetry }: ErrorFallbackProps) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-6">
      <div className="max-w-md rounded-2xl border border-white/5 bg-charcoal p-8 text-center">
        <h1 className="text-2xl font-semibold">Something went wrong</h1>
        <p className="mt-3 text-sm text-muted">
          {message ?? 'An unexpected error occurred. Please try again.'}
        </p>
        <button
          type="button"
          onClick={onRetry ?? (() => window.location.reload())}
          className="mt-6 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-obsidian transition hover:brightness-110"
        >
          Try again
        </button>
      </div>
    </main>
  );
}
