import { UserButton } from '@clerk/react';
import { Link, Outlet, ScrollRestoration } from 'react-router';
import { OfflineBanner } from './OfflineBanner';

export function AppLayout() {
  return (
    <div className="min-h-dvh">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:bg-background focus:p-3"
      >
        Skip to content
      </a>
      <header className="flex h-14 items-center justify-between border-b px-4 md:px-6">
        <Link to="/app" className="display text-lg text-primary">
          EL Swarm
        </Link>
        <UserButton />
      </header>
      <OfflineBanner />
      <main
        id="content"
        tabIndex={-1}
        className="mx-auto max-w-6xl px-4 py-6 outline-none md:px-6 md:py-8"
      >
        <Outlet />
      </main>
      <ScrollRestoration />
    </div>
  );
}
