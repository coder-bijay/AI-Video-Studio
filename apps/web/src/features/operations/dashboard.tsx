'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { buttonClass } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { formatDate, STATUS_LABELS } from '@/lib/labels';
import { STATUS_LABEL, STATUS_TONE } from '@/features/publishing/api';
import { type DashboardPost, useDashboard, usd } from './api';

const link = 'text-indigo-700 hover:underline dark:text-indigo-300';
const card = 'rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900';
const PLATFORM = { YOUTUBE: 'YouTube', INSTAGRAM: 'Instagram', TIKTOK: 'TikTok' } as const;

function Tile({
  label,
  value,
  hint,
  href,
  alert,
}: {
  label: string;
  value: string | number;
  hint: string;
  href: string;
  alert?: boolean;
}) {
  return (
    <Link
      href={href}
      className={`${card} block transition-colors hover:border-indigo-400 focus-visible:outline-2 focus-visible:outline-indigo-600`}
    >
      <span className="text-sm font-medium text-zinc-600 dark:text-zinc-400">{label}</span>
      <span
        className={`mt-1 block text-3xl font-semibold tabular-nums ${alert ? 'text-red-700 dark:text-red-300' : ''}`}
      >
        {value}
      </span>
      <span className="mt-1 block text-xs text-zinc-500">{hint}</span>
    </Link>
  );
}

function Panel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = `panel-${title.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <section aria-labelledby={id} className={card}>
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 id={id} className="font-semibold">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-zinc-500">{children}</p>
);

function PostRow({ p }: { p: DashboardPost }) {
  return (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <Badge tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</Badge>
      <span className="font-medium">{PLATFORM[p.platform]}</span>
      <span className="text-zinc-500">{p.account}</span>
      <span className="ml-auto text-xs text-zinc-500">
        {p.status === 'SCHEDULED' && p.scheduledAt
          ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
              new Date(p.scheduledAt),
            )
          : formatDate(p.publishedAt ?? p.scheduledAt ?? new Date().toISOString())}
      </span>
      {p.remoteUrl ? (
        <a href={p.remoteUrl} target="_blank" rel="noreferrer" className={`${link} text-xs`}>
          View
        </a>
      ) : null}
      {p.status === 'FAILED' && p.error ? (
        <span className="basis-full text-xs text-red-700 dark:text-red-300">{p.error}</span>
      ) : null}
    </li>
  );
}

/** Dashboard (PRD §9, P13-FE-01): what needs attention now, what is running, what went out. */
export function DashboardView() {
  const d = useDashboard();
  if (d.isPending) return <LoadingState label="Loading your dashboard" />;
  if (d.isError)
    return <ErrorState message="Could not load the dashboard." onRetry={() => void d.refetch()} />;
  const { counts: c } = d.data;
  if (!c.projects && !c.contentItems)
    return (
      <EmptyState
        title="No projects yet"
        description="Create a project for a channel or topic, such as Cat Facts or Science for Kids. Then add a video idea and the studio takes it from research to a published post."
        action={
          <Link href="/projects" className={buttonClass()}>
            Create a project
          </Link>
        }
      />
    );
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile
          label="Awaiting approval"
          value={c.awaitingApproval}
          hint="Rendered revisions that need your decision"
          href={
            d.data.awaitingApproval[0]
              ? `/content/${d.data.awaitingApproval[0].contentItemId}/review`
              : '/projects'
          }
        />
        <Tile
          label="Pending verification"
          value={c.pendingVerification}
          hint={`${String(c.claimsToReview)} claim${c.claimsToReview === 1 ? '' : 's'} need evidence or your review`}
          href="/projects"
        />
        <Tile
          label="Scheduled posts"
          value={c.scheduledPosts}
          hint={`${String(c.published30d)} published in the last 30 days`}
          href="/publishing?status=SCHEDULED"
        />
        <Tile
          label="Failures (7 days)"
          value={c.failed7d}
          hint={
            c.accountsNeedingAttention
              ? `${String(c.accountsNeedingAttention)} account needs reconnecting`
              : 'Jobs and posts that need a look'
          }
          href="/operations"
          alert={c.failed7d > 0 || c.accountsNeedingAttention > 0}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Needs your review">
          {d.data.awaitingApproval.length ? (
            <ul className="space-y-2 text-sm">
              {d.data.awaitingApproval.map((v) => (
                <li key={v.videoId} className="flex items-center gap-2">
                  <Link
                    href={`/content/${v.contentItemId}/review?video=${v.videoId}`}
                    className={link}
                  >
                    {v.title}
                  </Link>
                  <span className="text-zinc-500">revision {v.revision}</span>
                  {v.readyAt ? (
                    <span className="ml-auto text-xs text-zinc-500">{formatDate(v.readyAt)}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <Empty>Nothing waiting. New renders show up here.</Empty>
          )}
        </Panel>

        <Panel title="Running now">
          {d.data.runningJobs.length ? (
            <ul className="space-y-3 text-sm">
              {d.data.runningJobs.map((j) => (
                <li key={j.id}>
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{j.label}</span>
                    {j.title && j.link ? (
                      <Link href={j.link} className={`${link} truncate`}>
                        {j.title}
                      </Link>
                    ) : null}
                    <span className="ml-auto text-xs text-zinc-500 tabular-nums">
                      {j.status === 'QUEUED' ? 'Queued' : `${String(j.progress)}%`}
                    </span>
                  </div>
                  <div
                    className="mt-1 h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800"
                    role="progressbar"
                    aria-label={`${j.label} progress`}
                    aria-valuenow={j.progress}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="h-1.5 rounded-full bg-indigo-500 dark:bg-indigo-400"
                      style={{ width: `${String(Math.max(2, j.progress))}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No background work is running.</Empty>
          )}
        </Panel>

        <Panel
          title="Recent content"
          action={
            <Link href="/projects" className={`${link} text-sm`}>
              All projects
            </Link>
          }
        >
          {d.data.recentItems.length ? (
            <ul className="space-y-2 text-sm">
              {d.data.recentItems.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2">
                  <Link href={`/content/${i.id}`} className={`${link} min-w-0 truncate`}>
                    {i.title}
                  </Link>
                  <span className="text-xs text-zinc-500">{i.project.name}</span>
                  <span className="ml-auto">
                    <Badge
                      tone={
                        i.status === 'PUBLISHED' || i.status === 'APPROVED'
                          ? 'green'
                          : i.status === 'IN_REVIEW' || i.status === 'NEEDS_CLARIFICATION'
                            ? 'amber'
                            : 'neutral'
                      }
                    >
                      {STATUS_LABELS[i.status] ?? i.status}
                    </Badge>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No content yet.</Empty>
          )}
        </Panel>

        <Panel
          title="Publishing"
          action={
            <Link href="/publishing" className={`${link} text-sm`}>
              History
            </Link>
          }
        >
          {d.data.upcomingPosts.length || d.data.recentPosts.length ? (
            <div className="space-y-4">
              {d.data.upcomingPosts.length ? (
                <div>
                  <h3 className="mb-2 text-xs font-medium text-zinc-500 uppercase">Coming up</h3>
                  <ul className="space-y-2">
                    {d.data.upcomingPosts.map((p) => (
                      <PostRow key={p.id} p={p} />
                    ))}
                  </ul>
                </div>
              ) : null}
              {d.data.recentPosts.length ? (
                <div>
                  <h3 className="mb-2 text-xs font-medium text-zinc-500 uppercase">Recent</h3>
                  <ul className="space-y-2">
                    {d.data.recentPosts.map((p) => (
                      <PostRow key={p.id} p={p} />
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : (
            <Empty>Approve a revision, then publish or schedule it from its Review page.</Empty>
          )}
        </Panel>
      </div>

      <p className="text-sm text-zinc-500">
        Estimated provider cost in the last 30 days: <strong>{usd(c.estimatedCost30dUsd)}</strong>.{' '}
        <Link href="/operations#usage" className={link}>
          Usage details
        </Link>
      </p>
    </div>
  );
}
