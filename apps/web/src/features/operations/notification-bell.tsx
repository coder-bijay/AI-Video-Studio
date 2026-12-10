'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { type NotificationItem, useMarkNotificationsRead, useNotifications } from './api';

const ICON: Record<NotificationItem['kind'], { mark: string; label: string; cls: string }> = {
  JOB_FAILED: {
    mark: '!',
    label: 'Failed',
    cls: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200',
  },
  PUBLISH_FAILED: {
    mark: '!',
    label: 'Failed',
    cls: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200',
  },
  ACCOUNT_ATTENTION: {
    mark: '⚠',
    label: 'Attention',
    cls: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  },
  REVIEW_READY: {
    mark: '▶',
    label: 'Review',
    cls: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200',
  },
  PUBLISHED: {
    mark: '✓',
    label: 'Published',
    cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
  },
};

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${String(Math.floor(s / 60))} min ago`;
  if (s < 86400) return `${String(Math.floor(s / 3600))} h ago`;
  return `${String(Math.floor(s / 86400))} d ago`;
};

/** Header bell (P13-FE-02): failures, reviews, posts and accounts that need attention. */
export function NotificationBell() {
  const n = useNotifications();
  const read = useMarkNotificationsRead();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const unread = n.data?.unread ?? 0;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        className="relative rounded-md p-2 text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
        aria-label={unread ? `Notifications, ${String(unread)} unread` : 'Notifications'}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => {
          setOpen(!open);
        }}
      >
        <svg
          viewBox="0 0 24 24"
          className="h-5 w-5"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread ? (
          <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-red-600 px-1 text-[10px] leading-4 font-semibold text-white tabular-nums">
            {unread > 9 ? '9+' : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          role="region"
          aria-label="Notifications"
          className="absolute right-0 z-30 mt-2 w-[min(24rem,calc(100vw-2rem))] rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgb(16_13_34/0.04)] shadow-lg dark:border-zinc-800 dark:bg-zinc-950"
        >
          <div className="flex items-center justify-between border-b border-zinc-200 px-3 py-2 dark:border-zinc-800">
            <span className="text-sm font-semibold">Notifications</span>
            <button
              type="button"
              className="text-xs font-medium text-indigo-700 hover:underline disabled:text-zinc-400 disabled:no-underline dark:text-indigo-300"
              disabled={!unread || read.isPending}
              onClick={() => {
                read.mutate();
              }}
            >
              Mark all as read
            </button>
          </div>
          {n.isPending ? (
            <p className="p-3 text-sm text-zinc-500">Loading…</p>
          ) : n.isError ? (
            <p className="p-3 text-sm text-red-700">Could not load notifications.</p>
          ) : !n.data.items.length ? (
            <p className="p-3 text-sm text-zinc-500">You are all caught up.</p>
          ) : (
            <ul className="max-h-96 divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-900">
              {n.data.items.map((i) => {
                const icon = ICON[i.kind];
                const external = i.link.startsWith('http');
                const inner = (
                  <>
                    <span
                      className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${icon.cls}`}
                      aria-label={icon.label}
                      role="img"
                    >
                      {icon.mark}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-sm ${i.unread ? 'font-semibold' : ''}`}>
                        {i.title}
                      </span>
                      {i.body ? (
                        <span className="block truncate text-xs text-zinc-500">{i.body}</span>
                      ) : null}
                      <span className="block text-xs text-zinc-400">{ago(i.at)}</span>
                    </span>
                    {i.unread ? (
                      <span
                        className="mt-2 h-2 w-2 shrink-0 rounded-full bg-indigo-500"
                        aria-label="Unread"
                        role="img"
                      />
                    ) : null}
                  </>
                );
                const cls = 'flex gap-3 px-3 py-2.5 hover:bg-zinc-50 dark:hover:bg-zinc-900';
                return (
                  <li key={i.id}>
                    {external ? (
                      <a href={i.link} target="_blank" rel="noreferrer" className={cls}>
                        {inner}
                      </a>
                    ) : (
                      <Link
                        href={i.link}
                        className={cls}
                        onClick={() => {
                          setOpen(false);
                        }}
                      >
                        {inner}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
