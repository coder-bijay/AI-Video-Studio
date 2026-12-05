'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { ProfileMenu } from '@/components/profile-menu';
import { Button, Loading } from '@/components/ui';
import { api, useMe } from '@/lib/api';

/** In the order the work happens: plan, gather media, make, connect, post. */
const NAV: { group: string; items: { href: string; label: string; icon: IconName }[] }[] = [
  { group: 'Start', items: [{ href: '/', label: 'Home', icon: 'home' }] },
  {
    group: '1 · Make',
    items: [
      { href: '/projects', label: 'Projects', icon: 'folder' },
      { href: '/media', label: 'Photos & clips', icon: 'image' },
      { href: '/library', label: 'My videos', icon: 'film' },
    ],
  },
  {
    group: '2 · Share',
    items: [
      { href: '/integrations', label: 'Social accounts', icon: 'link' },
      { href: '/publishing', label: 'Posting history', icon: 'send' },
    ],
  },
  { group: 'Account', items: [{ href: '/settings', label: 'Settings', icon: 'gear' }] },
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
      <aside
        id="app-nav"
        className={`${open ? 'block' : 'hidden'} border-b border-line bg-white md:block md:sticky md:top-0 md:flex md:h-screen md:w-60 md:shrink-0 md:flex-col md:overflow-y-auto md:border-b-0 md:border-r`}
      >
        <div className="px-5 py-5 text-lg font-semibold">
          <span aria-hidden="true">🎬 </span>Video Studio
        </div>
        <div className="px-3 pb-3">
          <Link
            href="/create"
            onClick={() => setOpen(false)}
            className="flex items-center justify-center gap-1.5 rounded-lg bg-brand px-3 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-indigo-700"
          >
            <Icon name="plus" /> New video
          </Link>
        </div>
        <nav className="space-y-5 px-3" aria-label="Main">
          {NAV.map((g) => (
            <div key={g.group}>
              <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.group}</p>
              <ul className="space-y-0.5">
                {g.items.map((n) => {
                  const active = n.href === '/' ? path === '/' : path.startsWith(n.href);
                  return (
                    <li key={n.href}>
                      <Link
                        href={n.href}
                        onClick={() => setOpen(false)}
                        aria-current={active ? 'page' : undefined}
                        className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition ${active ? 'bg-brand-soft font-medium text-brand' : 'text-slate-600 hover:bg-slate-100 hover:text-ink'}`}
                      >
                        <Icon name={n.icon} className={`h-[18px] w-[18px] ${active ? 'text-brand' : 'text-slate-400'}`} />
                        {n.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="mt-6 border-t border-line p-3 md:sticky md:bottom-0 md:mt-auto md:bg-white">
          {me.data && <ProfileMenu me={me.data} onSignOut={logout} onNavigate={() => setOpen(false)} />}
        </div>
      </aside>
      <div className="flex-1">
        <div className="flex items-center justify-between border-b border-line bg-white px-4 py-3 md:hidden">
          <span className="font-semibold">
            <span aria-hidden="true">🎬 </span>Video Studio
          </span>
          <Button variant="secondary" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="app-nav">
            <Icon name="menu" /> Menu
          </Button>
        </div>
        <main id="main" tabIndex={-1} className="mx-auto max-w-6xl p-4 outline-none md:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
