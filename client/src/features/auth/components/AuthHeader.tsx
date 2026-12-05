import type { ReactNode } from 'react';

export function AuthHeader({ title, description }: { title: string; description?: ReactNode }) {
  return (
    <header className="mb-8 grid gap-2">
      <h1 className="text-h2">{title}</h1>
      {description && <p className="text-muted">{description}</p>}
    </header>
  );
}
