'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, Loading } from '@/components/ui';
import { api, useMe } from '@/lib/api';

const NAV = [
  { href: '/', label: 'Dashboard' },
  { href: '/library', label: 'My videos' },
  { href: '/projects', label: 'Projects' },
  { href: '/media', label: 'Media Library' },
  { href: '/publishing', label: 'Publishing' },
  { href: '/integrations', label: 'Integrations' },
  { href: '/settings', label: 'Settings' },
];

/** Protected shell: redirects to /login when the session is missing or expired. */
export default function AppLayout({ children }: { children: ReactNode }) {
  const me = useMe();
  const router = useRouter();
  const path = usePathname();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (me.isError) router.replace('/login');
  }, [me.isError, router]);

  if (me.isLoading || me.isError) return <Loading />;

  const logout = async () => {
    await api.post('/auth/logout');
    router.replace('/login');
  };

  return (
    <div className="min-h-screen md:flex">
      <a href="#main" className="skip-link">
        Skip to main content
      </a>
      <aside id="app-nav" className={`${open ? 'block' : 'hidden'} border-b border-line bg-white md:block md:min-h-screen md:w-60 md:border-b-0 md:border-r`}>
        <div className="px-5 py-5 text-lg font-semibold">
          <span aria-hidden="true">🎬 </span>Video Studio
        </div>
        <div className="px-3 pb-3">
          <Link
            href="/create"
            onClick={() => setOpen(false)}
            className="flex items-center justify-center gap-1.5 rounded-lg bg-brand px-3 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-indigo-700"
          >
            <span aria-hidden="true">＋</span> New video
          </Link>
        </div>
        <nav className="space-y-1 px-3" aria-label="Main">
          {NAV.map((n) => {
            const active = n.href === '/' ? path === '/' : path.startsWith(n.href);
            return (
              <Link
                key={n.href}
                href={n.href}
                onClick={() => setOpen(false)}
                aria-current={active ? 'page' : undefined}
                className={`block rounded-lg px-3 py-2 text-sm ${active ? 'bg-brand-soft font-medium text-brand' : 'text-slate-600 hover:bg-slate-50'}`}
              >
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-6 border-t border-line px-5 py-4 text-xs text-muted">
          <p className="truncate">{me.data?.email}</p>
          <Button variant="ghost" className="-ml-3 mt-1" onClick={logout}>
            Sign out
          </Button>
        </div>
      </aside>
      <div className="flex-1">
        <div className="flex items-center justify-between border-b border-line bg-white px-4 py-3 md:hidden">
          <span className="font-semibold">
            <span aria-hidden="true">🎬 </span>Video Studio
          </span>
          <Button variant="secondary" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="app-nav">
            Menu
          </Button>
        </div>
        <main id="main" tabIndex={-1} className="mx-auto max-w-6xl p-4 outline-none md:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
