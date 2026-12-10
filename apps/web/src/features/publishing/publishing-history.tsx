'use client';

import { ApiError } from '@uvs/api-client';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { formatDate } from '@/lib/labels';
import type { SocialPlatform } from '@/features/social/api';
import { privacyLabel } from '@/features/social/integrations';
import {
  type PublishFilters,
  type PublishJobView,
  type PublishStatus,
  STATUS_LABEL,
  STATUS_TONE,
  useCancelPublish,
  usePublishJob,
  usePublishJobs,
  useRetryPublish,
} from './api';

const input =
  'rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';
const link = 'text-indigo-700 hover:underline dark:text-indigo-300';
const PLATFORM_LABEL: Record<SocialPlatform, string> = {
  YOUTUBE: 'YouTube',
  INSTAGRAM: 'Instagram',
  TIKTOK: 'TikTok',
};

const fmt = new Intl.NumberFormat('en', { notation: 'compact' });
/** "1.2K views · 80 likes · 5 comments", leaving out what the platform does not give. */
export function statLine(s: {
  views: number | null;
  likes: number | null;
  comments: number | null;
}) {
  return [
    s.views === null ? null : `${fmt.format(s.views)} views`,
    s.likes === null ? null : `${fmt.format(s.likes)} likes`,
    s.comments === null ? null : `${fmt.format(s.comments)} comments`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Publishing (PRD §9, P12-FE-03): every post with its status, logs, retry and cancel. */
export function PublishingHistory({ videoId, status }: { videoId?: string; status?: string }) {
  const [filters, setFilters] = useState<PublishFilters>({
    status: status && status in STATUS_LABEL ? (status as PublishStatus) : '',
    platform: '',
    page: 1,
    ...(videoId ? { videoId } : {}),
  });
  const [open, setOpen] = useState<string | null>(null);
  const jobs = usePublishJobs(filters);
  const set = (p: Partial<PublishFilters>) => {
    setFilters((f) => ({ ...f, page: 1, ...p }));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label>
          <span className="mb-1 block font-medium">Status</span>
          <select
            className={input}
            value={filters.status}
            onChange={(e) => {
              set({ status: e.target.value as PublishStatus | '' });
            }}
          >
            <option value="">All</option>
            {(Object.keys(STATUS_LABEL) as PublishStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="mb-1 block font-medium">Platform</span>
          <select
            className={input}
            value={filters.platform}
            onChange={(e) => {
              set({ platform: e.target.value as SocialPlatform | '' });
            }}
          >
            <option value="">All</option>
            {(Object.keys(PLATFORM_LABEL) as SocialPlatform[]).map((p) => (
              <option key={p} value={p}>
                {PLATFORM_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
        {filters.videoId ? (
          <button
            type="button"
            className={`${link} pb-2`}
            onClick={() => {
              setFilters(({ videoId: _v, ...rest }) => ({ ...rest, page: 1 }));
            }}
          >
            Showing one revision · show all
          </button>
        ) : null}
      </div>

      {jobs.isPending ? (
        <LoadingState label="Loading posts" />
      ) : jobs.isError ? (
        <ErrorState message="Could not load posts." onRetry={() => void jobs.refetch()} />
      ) : !jobs.data.items.length ? (
        <EmptyState
          icon="send"
          title="No posts yet"
          description="Approve a revision on its Review page, then publish or schedule it from there."
        />
      ) : (
        <>
          <ul className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {jobs.data.items.map((j) => (
              <JobRow
                key={j.id}
                job={j}
                open={open === j.id}
                onToggle={() => {
                  setOpen(open === j.id ? null : j.id);
                }}
              />
            ))}
          </ul>
          <Pager
            page={jobs.data.page}
            pages={Math.max(1, Math.ceil(jobs.data.total / jobs.data.pageSize))}
            onPage={(page) => {
              setFilters((f) => ({ ...f, page }));
            }}
          />
        </>
      )}
    </div>
  );
}

function Pager({
  page,
  pages,
  onPage,
}: {
  page: number;
  pages: number;
  onPage: (p: number) => void;
}) {
  if (pages < 2) return null;
  return (
    <nav aria-label="Pages" className="flex items-center gap-3 text-sm">
      <Button
        variant="secondary"
        disabled={page <= 1}
        onClick={() => {
          onPage(page - 1);
        }}
      >
        Previous
      </Button>
      <span>
        Page {page} of {pages}
      </span>
      <Button
        variant="secondary"
        disabled={page >= pages}
        onClick={() => {
          onPage(page + 1);
        }}
      >
        Next
      </Button>
    </nav>
  );
}

function JobRow({
  job,
  open,
  onToggle,
}: {
  job: PublishJobView;
  open: boolean;
  onToggle: () => void;
}) {
  const retry = useRetryPublish();
  const cancel = useCancelPublish();
  const [error, setError] = useState<string | null>(null);
  const onError = (e: unknown) => {
    setError(e instanceof ApiError ? e.message : 'Something went wrong');
  };
  const title = job.metadata.title || job.metadata.caption.slice(0, 80) || 'Untitled';
  return (
    <li className="space-y-2 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Badge tone={STATUS_TONE[job.status]}>{STATUS_LABEL[job.status]}</Badge>
        <span className="font-medium">{PLATFORM_LABEL[job.platform]}</span>
        <span className="text-zinc-500">{job.account.displayName}</span>
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="text-xs text-zinc-500">
          {job.status === 'SCHEDULED' && job.scheduledLocal
            ? `for ${job.scheduledLocal}`
            : job.publishedAt
              ? formatDate(job.publishedAt)
              : formatDate(job.createdAt)}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Link href={`/content/${job.contentItemId}/review?video=${job.videoId}`} className={link}>
          Revision {job.revision}
        </Link>
        {job.remoteUrl ? (
          <a href={job.remoteUrl} target="_blank" rel="noreferrer" className={link}>
            View post
          </a>
        ) : null}
        {job.stats ? (
          <span
            className="text-xs text-zinc-500 tabular-nums"
            title={`Read ${formatDate(job.stats.at)}`}
          >
            {statLine(job.stats)}
          </span>
        ) : null}
        <button type="button" className={link} onClick={onToggle} aria-expanded={open}>
          {open ? 'Hide details' : 'Details'}
        </button>
        {job.canRetry ? (
          <Button
            variant="secondary"
            disabled={retry.isPending}
            onClick={() => {
              setError(null);
              retry.mutate(job.id, { onError });
            }}
          >
            {retry.isPending ? 'Retrying…' : 'Retry'}
          </Button>
        ) : null}
        {job.canCancel ? (
          <Button
            variant="secondary"
            disabled={cancel.isPending}
            onClick={() => {
              if (!window.confirm('Cancel this post? It will not be sent.')) return;
              setError(null);
              cancel.mutate(job.id, { onError });
            }}
          >
            Cancel
          </Button>
        ) : null}
      </div>
      {job.error && job.status !== 'PUBLISHED' ? (
        <p className="text-red-700 dark:text-red-300">{job.error}</p>
      ) : null}
      {error ? (
        <p role="alert" className="text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
      {open ? <JobDetails id={job.id} /> : null}
    </li>
  );
}

function JobDetails({ id }: { id: string }) {
  const job = usePublishJob(id);
  if (job.isPending) return <LoadingState />;
  if (job.isError) return <ErrorState message="Could not load details." />;
  const j = job.data;
  return (
    <div className="grid gap-4 rounded bg-zinc-50 p-3 md:grid-cols-2 dark:bg-zinc-900">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        {j.metadata.title ? (
          <>
            <dt className="text-zinc-500">Title</dt>
            <dd>{j.metadata.title}</dd>
          </>
        ) : null}
        <dt className="text-zinc-500">Caption</dt>
        <dd className="whitespace-pre-wrap">{j.metadata.caption || '—'}</dd>
        <dt className="text-zinc-500">Hashtags</dt>
        <dd>{j.metadata.hashtags.map((h) => `#${h}`).join(' ') || '—'}</dd>
        <dt className="text-zinc-500">Visibility</dt>
        <dd>{j.metadata.privacy ? privacyLabel(j.metadata.privacy) : '—'}</dd>
        <dt className="text-zinc-500">Attempts</dt>
        <dd>{j.attempts}</dd>
        {j.timezone ? (
          <>
            <dt className="text-zinc-500">Time zone</dt>
            <dd>{j.timezone}</dd>
          </>
        ) : null}
        <dt className="text-zinc-500">SHA-256</dt>
        <dd>
          <code className="break-all">{j.checksum}</code>
        </dd>
      </dl>
      <ol className="space-y-1 text-xs" aria-label="Activity">
        {(j.logs ?? []).map((l, i) => (
          <li key={String(i)} className="flex gap-2">
            <span className="shrink-0 text-zinc-500">{formatDate(l.at)}</span>
            <span
              className={
                l.level === 'error'
                  ? 'text-red-700 dark:text-red-300'
                  : l.level === 'warn'
                    ? 'text-amber-800 dark:text-amber-300'
                    : ''
              }
            >
              {l.message}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
