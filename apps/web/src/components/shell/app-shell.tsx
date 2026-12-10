'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { useLogout, useSession } from '@/features/auth/session';
import { NotificationBell } from '@/features/operations/notification-bell';
import { redirectToLogin } from '@/lib/api';
import { Icon } from '../ui/icons';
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
              className={`group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                active
                  ? 'bg-white/10 text-white shadow-[inset_2px_0_0_var(--color-spark)]'
                  : 'text-indigo-100/60 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Icon
                name={item.icon}
                className={`size-[18px] shrink-0 ${active ? 'text-spark' : 'text-indigo-200/50 group-hover:text-indigo-100'}`}
              />
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** The studio's mark: a play triangle cut from a rounded frame. Drawn for this app. */
function Brand() {
  return (
    <Link href="/dashboard" className="mb-7 flex items-center gap-2.5 px-3">
      <span className="grid size-8 place-items-center rounded-[10px] bg-gradient-to-br from-spark via-fuchsia-500 to-indigo-500 shadow-[0_6px_18px_-6px_var(--color-spark)]">
        <svg viewBox="0 0 24 24" className="size-4 text-white" aria-hidden>
          <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />
        </svg>
      </span>
      <span className="font-display text-[15px] leading-tight font-bold text-white">
        Video Studio
        <span className="block text-[11px] font-medium text-indigo-200/60">
          AI made, yours to own
        </span>
      </span>
    </Link>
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
      <aside className="hidden w-60 shrink-0 bg-ink-950 bg-[radial-gradient(120%_60%_at_0%_0%,rgb(99_102_241/0.25),transparent_40%)] md:block">
        <div className="sticky top-0 px-3 py-5">
          <Brand />
          <nav aria-label="Main">
            <NavLinks />
          </nav>
        </div>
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
            className="absolute inset-y-0 left-0 w-64 bg-ink-950 px-3 py-5 shadow-xl"
          >
            <Brand />
            <NavLinks
              onNavigate={() => {
                setMenuOpen(false);
              }}
            />
          </nav>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-zinc-200/70 bg-white/80 px-4 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/80">
          <button
            type="button"
            className="rounded-md p-2 text-sm md:hidden"
            aria-label="Open navigation"
            aria-expanded={menuOpen}
            onClick={() => {
              setMenuOpen(true);
            }}
          >
            <Icon name="menu" />
          </button>
          <div className="flex-1" />
          <div className="flex items-center gap-3 text-sm">
            <NotificationBell />
            <span className="hidden items-center gap-2 text-zinc-700 sm:inline-flex dark:text-zinc-300">
              <span
                aria-hidden
                className="grid size-7 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-spark text-xs font-bold text-white"
              >
                {user.displayName.slice(0, 1).toUpperCase()}
              </span>
              <span data-testid="current-user">{user.displayName}</span>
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
