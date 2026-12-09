'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { useLogout, useSession } from '@/features/auth/session';
import { NotificationBell } from '@/features/operations/notification-bell';
import { redirectToLogin } from '@/lib/api';
import { ErrorState, LoadingState } from '../ui/states';
import { NAV_ITEMS } from './nav';

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <ul className="flex flex-col gap-0.5">
      {NAV_ITEMS.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={`block rounded-md px-3 py-2 text-sm font-medium ${
                active
                  ? 'bg-zinc-200 text-zinc-900 dark:bg-zinc-800 dark:text-white'
                  : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-white'
              }`}
            >
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Authenticated layout: loads the session, then renders sidebar, top bar and page. */
export function AppShell({ children }: { children: ReactNode }) {
  const session = useSession();
  const logout = useLogout();
  const [menuOpen, setMenuOpen] = useState(false);

  const unauthenticated =
    session.error && 'status' in session.error && session.error.status === 401;
  useEffect(() => {
    if (unauthenticated) redirectToLogin();
  }, [unauthenticated]);

  if (session.isPending || unauthenticated) return <LoadingState label="Loading your workspace" />;
  if (session.isError) {
    return (
      <div className="mx-auto max-w-md p-8">
        <ErrorState message="Could not load your session." onRetry={() => void session.refetch()} />
      </div>
    );
  }
  const user = session.data;

  return (
    <div className="flex min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <aside className="hidden w-60 shrink-0 border-r border-zinc-200 bg-white px-3 py-4 md:block dark:border-zinc-800 dark:bg-zinc-950">
        <div className="mb-6 px-3 text-sm font-semibold">AI Video Studio</div>
        <nav aria-label="Main">
          <NavLinks />
        </nav>
      </aside>

      {menuOpen ? (
        <div
          className="fixed inset-0 z-40 md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/40"
            aria-label="Close navigation"
            onClick={() => {
              setMenuOpen(false);
            }}
          />
          <nav
            aria-label="Main"
            className="absolute inset-y-0 left-0 w-64 bg-white px-3 py-4 shadow-xl dark:bg-zinc-950"
          >
            <div className="mb-6 px-3 text-sm font-semibold">AI Video Studio</div>
            <NavLinks
              onNavigate={() => {
                setMenuOpen(false);
              }}
            />
          </nav>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-zinc-200 bg-white px-4 dark:border-zinc-800 dark:bg-zinc-950">
          <button
            type="button"
            className="rounded-md p-2 text-sm md:hidden"
            aria-label="Open navigation"
            aria-expanded={menuOpen}
            onClick={() => {
              setMenuOpen(true);
            }}
          >
            ☰
          </button>
          <div className="flex-1" />
          <div className="flex items-center gap-3 text-sm">
            <NotificationBell />
            <span
              className="hidden text-zinc-600 sm:inline dark:text-zinc-400"
              data-testid="current-user"
            >
              {user.displayName}
            </span>
            <button
              type="button"
              onClick={() => void logout()}
              className="rounded-md px-2.5 py-1.5 font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Sign out
            </button>
          </div>
        </header>
        <main id="main" className="flex-1 px-4 py-6 sm:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
