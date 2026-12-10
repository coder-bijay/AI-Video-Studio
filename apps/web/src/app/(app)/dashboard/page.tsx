'use client';

import Link from 'next/link';
import { buttonClass } from '@/components/ui/button';
import { Icon } from '@/components/ui/icons';
import { useSession } from '@/features/auth/session';
import { DashboardView } from '@/features/operations/dashboard';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export default function DashboardPage() {
  const { data: user } = useSession();
  return (
    <div className="mx-auto max-w-6xl">
      <section className="relative mb-7 overflow-hidden rounded-3xl bg-ink-950 bg-[radial-gradient(80%_140%_at_100%_0%,rgb(255_92_138/0.35),transparent_55%),radial-gradient(60%_120%_at_0%_100%,rgb(99_102_241/0.45),transparent_60%)] px-6 py-8 text-white sm:px-9">
        <svg
          aria-hidden
          viewBox="0 0 200 200"
          className="pointer-events-none absolute -right-6 -bottom-16 hidden size-64 text-white/10 sm:block"
        >
          <circle cx="100" cy="100" r="92" fill="none" stroke="currentColor" strokeWidth="2" />
          <circle cx="100" cy="100" r="60" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M84 70v60l50-30z" fill="currentColor" />
        </svg>
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div>
            <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">
              {user ? `${greeting()}, ${user.displayName}` : 'Dashboard'}
            </h1>
            <p className="mt-2 max-w-lg text-indigo-100/75">
              What needs your attention, what is running, and what went out.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/projects"
              className={buttonClass(
                'secondary',
                'border-white/20! bg-white/10! text-white! hover:bg-white/20!',
              )}
            >
              <Icon name="folder" className="size-4" />
              Your projects
            </Link>
            <Link
              href="/projects/new"
              className={buttonClass('primary', 'bg-white! text-ink-950! hover:bg-indigo-50!')}
            >
              <Icon name="plus" className="size-4" />
              New project
            </Link>
          </div>
        </div>
      </section>
      <DashboardView />
    </div>
  );
}
