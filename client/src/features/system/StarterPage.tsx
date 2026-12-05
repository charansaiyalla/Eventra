import { APP_NAME } from '@eventra/shared';
import { CircleAlert, CircleCheck, LoaderCircle, Ticket } from 'lucide-react';

import { useApiHealth } from './api';

function ApiStatus() {
  const { data, isPending, isError, refetch } = useApiHealth();

  if (isPending) {
    return (
      <span className="inline-flex items-center gap-2 text-muted">
        <LoaderCircle className="size-4 animate-spin" aria-hidden />
        Checking API…
      </span>
    );
  }

  if (isError) {
    return (
      <span className="inline-flex items-center gap-2 text-accent">
        <CircleAlert className="size-4" aria-hidden />
        API unreachable
        <button
          type="button"
          onClick={() => void refetch()}
          className="ml-1 underline underline-offset-4 hover:text-foreground"
        >
          Retry
        </button>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-2 text-foreground">
      <CircleCheck className="size-4 text-emerald-400" aria-hidden />
      API online · {data.environment}
    </span>
  );
}

/** Temporary starter screen proving the frontend stack is wired up. */
export function StarterPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 py-16">
      <div className="w-full max-w-xl rounded-3xl border border-white/5 bg-charcoal p-10 shadow-2xl shadow-black/40">
        <div className="flex size-12 items-center justify-center rounded-xl bg-accent/10 text-accent">
          <Ticket className="size-6" aria-hidden />
        </div>

        <h1 className="mt-6 text-4xl font-bold sm:text-5xl">{APP_NAME}</h1>
        <p className="mt-3 text-muted">
          Monorepo foundation is running. Features arrive in upcoming modules.
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface px-4 py-3 text-sm">
          <span className="font-heading font-medium text-muted">Backend status</span>
          <ApiStatus />
        </div>
      </div>
    </main>
  );
}
