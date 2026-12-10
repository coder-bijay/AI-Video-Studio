'use client';

import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/labels';
import { useRefreshStats, usePublishStats } from './api';

const fmt = new Intl.NumberFormat('en', { notation: 'compact' });

/**
 * Post-publish analytics: views, likes and comments across published posts. Opening the page
 * reads fresh counts once (the server skips posts read in the last 15 minutes).
 */
export function StatsSummary() {
  const stats = usePublishStats();
  const refresh = useRefreshStats();
  const asked = useRef(false);
  const published = stats.data?.published ?? 0;
  useEffect(() => {
    if (asked.current || !published) return;
    asked.current = true;
    refresh.mutate();
  }, [published, refresh]);
  if (!stats.data || !published) return null;
  const s = stats.data;
  const tiles = [
    ['Views', s.views],
    ['Likes', s.likes],
    ['Comments', s.comments],
    ['Published posts', s.published],
  ] as const;
  return (
    <section className="mb-5 space-y-2">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map(([label, n]) => (
          <div
            key={label}
            className="rounded-2xl border border-zinc-200/80 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <p className="text-xs font-medium text-zinc-500">{label}</p>
            <p className="font-display text-2xl font-bold tabular-nums">{fmt.format(n)}</p>
          </div>
        ))}
      </div>
      <p className="flex flex-wrap items-center gap-3 text-xs text-zinc-500">
        {s.lastReadAt
          ? `From ${String(s.measured)} of ${String(s.published)} posts, read ${formatDate(s.lastReadAt)}. Instagram gives likes and comments only; TikTok counts need its video.list permission.`
          : 'Counts are read from each platform after posting.'}
        <Button
          variant="ghost"
          className="px-2 py-1 text-xs"
          disabled={refresh.isPending}
          onClick={() => {
            refresh.mutate();
          }}
        >
          {refresh.isPending ? 'Reading…' : 'Refresh'}
        </Button>
      </p>
    </section>
  );
}
