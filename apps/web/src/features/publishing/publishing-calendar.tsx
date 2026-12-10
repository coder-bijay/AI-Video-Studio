'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorState, LoadingState } from '@/components/ui/states';
import type { SocialPlatform } from '@/features/social/api';
import { type PublishJobView, STATUS_LABEL, usePublishJobs } from './api';

const PLATFORM_SHORT: Record<SocialPlatform, string> = {
  YOUTUBE: 'YT',
  INSTAGRAM: 'IG',
  TIKTOK: 'TT',
};

const CHIP: Record<PublishJobView['status'], string> = {
  SCHEDULED:
    'bg-indigo-50 text-indigo-800 ring-indigo-200 dark:bg-indigo-950 dark:text-indigo-200 dark:ring-indigo-800',
  QUEUED:
    'bg-zinc-100 text-zinc-700 ring-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:ring-zinc-700',
  UPLOADING:
    'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950 dark:text-amber-200 dark:ring-amber-800',
  PROCESSING:
    'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950 dark:text-amber-200 dark:ring-amber-800',
  PUBLISHED:
    'bg-emerald-50 text-emerald-800 ring-emerald-200 dark:bg-emerald-950 dark:text-emerald-200 dark:ring-emerald-800',
  FAILED: 'bg-red-50 text-red-800 ring-red-200 dark:bg-red-950 dark:text-red-200 dark:ring-red-800',
  CANCELLED:
    'bg-zinc-50 text-zinc-400 line-through ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800',
};

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** The day a post sits on: when it went out, else when it is due, else when it was made. */
export const postDay = (j: PublishJobView) =>
  new Date(j.publishedAt ?? j.scheduledAt ?? j.createdAt);

const dayKey = (d: Date) =>
  `${String(d.getFullYear())}-${String(d.getMonth() + 1)}-${String(d.getDate())}`;

/** Monday-first weeks covering the whole month, in the viewer's time zone. */
export function monthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - ((first.getDay() + 6) % 7));
  const last = new Date(year, month + 1, 0);
  const days = Math.ceil((((first.getDay() + 6) % 7) + last.getDate()) / 7) * 7;
  return Array.from(
    { length: days },
    (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i),
  );
}

/** Content calendar: every post of a month on the day it went out or is due, across platforms. */
export function PublishingCalendar() {
  const now = new Date();
  const [cursor, setCursor] = useState({ year: now.getFullYear(), month: now.getMonth() });
  const days = useMemo(() => monthGrid(cursor.year, cursor.month), [cursor]);
  const from = days[0] ?? now;
  const last = days[days.length - 1] ?? now;
  const to = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1);
  const jobs = usePublishJobs({ from: from.toISOString(), to: to.toISOString(), pageSize: 100 });

  const byDay = useMemo(() => {
    const m = new Map<string, PublishJobView[]>();
    for (const j of jobs.data?.items ?? []) {
      const k = dayKey(postDay(j));
      m.set(k, [...(m.get(k) ?? []), j]);
    }
    for (const list of m.values()) list.sort((a, b) => +postDay(a) - +postDay(b));
    return m;
  }, [jobs.data]);

  const move = (delta: number) => {
    setCursor(({ year, month }) => {
      const d = new Date(year, month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  };
  const title = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(
    new Date(cursor.year, cursor.month, 1),
  );
  const today = dayKey(now);
  const time = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' });

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          aria-label="Previous month"
          onClick={() => {
            move(-1);
          }}
        >
          ‹
        </Button>
        <Button
          variant="secondary"
          aria-label="Next month"
          onClick={() => {
            move(1);
          }}
        >
          ›
        </Button>
        <h2 className="ml-2 font-display text-lg font-semibold">{title}</h2>
        <Button
          variant="ghost"
          className="ml-auto"
          onClick={() => {
            setCursor({ year: now.getFullYear(), month: now.getMonth() });
          }}
        >
          Today
        </Button>
      </div>
      {jobs.isPending ? (
        <LoadingState label="Loading the calendar" />
      ) : jobs.isError ? (
        <ErrorState message="Could not load posts." onRetry={() => void jobs.refetch()} />
      ) : (
        <>
          {jobs.data.total > jobs.data.items.length ? (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              Showing the latest {String(jobs.data.items.length)} of {String(jobs.data.total)} posts
              this month. Use the list to see them all.
            </p>
          ) : null}
          <div className="grid grid-cols-7 overflow-hidden rounded-xl border border-zinc-200 text-sm dark:border-zinc-800">
            {WEEKDAYS.map((d) => (
              <div
                key={d}
                className="border-b border-zinc-200 bg-zinc-50 px-2 py-1.5 text-xs font-semibold text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900"
              >
                {d}
              </div>
            ))}
            {days.map((d) => {
              const k = dayKey(d);
              const list = byDay.get(k) ?? [];
              const inMonth = d.getMonth() === cursor.month;
              return (
                <div
                  key={k}
                  className={`min-h-24 border-b border-l border-zinc-200 p-1.5 first:border-l-0 dark:border-zinc-800 [&:nth-child(7n+1)]:border-l-0 ${inMonth ? '' : 'bg-zinc-50/60 text-zinc-400 dark:bg-zinc-900/40'}`}
                >
                  <div
                    className={`mb-1 text-xs font-medium ${k === today ? 'inline-grid size-5 place-items-center rounded-full bg-indigo-600 text-white' : ''}`}
                  >
                    {d.getDate()}
                  </div>
                  <ul className="space-y-1">
                    {list.map((j) => (
                      <li key={j.id}>
                        <Link
                          href={`/content/${j.contentItemId}/review?video=${j.videoId}`}
                          title={`${STATUS_LABEL[j.status]} · ${j.account.displayName} · ${j.metadata.title}`}
                          className={`block truncate rounded-md px-1.5 py-0.5 text-xs ring-1 ${CHIP[j.status]}`}
                        >
                          <span className="font-semibold">{PLATFORM_SHORT[j.platform]}</span>{' '}
                          {time.format(postDay(j))} · {j.metadata.title || 'Untitled'}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
          <p className="text-xs text-zinc-500">
            Times are in your time zone. Indigo is scheduled, green is published, red failed. Open a
            post to change it on its review page.
          </p>
        </>
      )}
    </div>
  );
}
