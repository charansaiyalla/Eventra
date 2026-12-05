import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="font-heading text-sm font-medium tracking-widest text-accent">404</p>
      <h1 className="text-3xl font-bold">Page not found</h1>
      <Link
        to="/"
        className="text-sm text-muted underline underline-offset-4 hover:text-foreground"
      >
        Back to home
      </Link>
    </main>
  );
}
