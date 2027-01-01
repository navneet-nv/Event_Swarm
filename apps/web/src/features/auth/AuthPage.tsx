import type { ReactNode } from 'react';
import { Link } from 'react-router';

export function AuthPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-6">
      <Link to="/" className="display text-lg text-primary">
        EL Swarm
      </Link>
      <h1 className="display text-3xl">{title}</h1>
      {children}
    </main>
  );
}
