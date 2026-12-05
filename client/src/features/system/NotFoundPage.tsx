import { Link } from 'react-router';

import { Button } from '@/components/ui/button';

export function NotFoundPage() {
  return (
    <main className="flex min-h-[70vh] flex-col items-center justify-center gap-5 px-6 text-center">
      <p className="font-heading text-display font-bold text-white/10" aria-hidden>
        404
      </p>
      <h1 className="text-h2">This page isn't on the lineup</h1>
      <p className="max-w-md text-muted">The page you're looking for doesn't exist or has moved.</p>
      <Button asChild variant="outline">
        <Link to="/">Back to home</Link>
      </Button>
    </main>
  );
}
