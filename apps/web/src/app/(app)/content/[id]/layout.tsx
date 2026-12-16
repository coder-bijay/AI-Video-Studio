'use client';

import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Icon, type IconName } from '@/components/ui/icons';
import { MODE_INFO } from '@/features/briefs/modes';
import { type StepKey, type StepState, useProgress } from '@/features/progress/api';
import { useContentItem, useProject } from '@/features/projects/api';
import { STATUS_LABELS } from '@/lib/labels';

const TABS: { label: string; path: string; icon: IconName; step: StepKey | null }[] = [
  { label: 'Overview', path: '', icon: 'dashboard', step: null },
  { label: 'Script', path: '/script', icon: 'quote', step: 'script' },
  { label: 'Media', path: '/media', icon: 'image', step: 'media' },
  { label: 'Video', path: '/video', icon: 'play', step: 'video' },
  { label: 'Review & publish', path: '/review', icon: 'send', step: 'review' },
];

const DOT: Record<StepState, { cls: string; word: string }> = {
  done: { cls: 'bg-emerald-500', word: 'done' },
  working: { cls: 'bg-indigo-500 motion-safe:animate-pulse', word: 'running' },
  blocked: { cls: 'bg-amber-500', word: 'needs you' },
  todo: { cls: 'bg-zinc-300 dark:bg-zinc-600', word: 'to do' },
  skipped: { cls: 'bg-zinc-200 dark:bg-zinc-700', word: 'not needed' },
};

/**
 * One header for every page of a video: where it sits, what kind of video it is, and tabs for each
 * studio with that step's state, so moving between script, media, video and review is one click.
 */
export default function ContentLayout({ children }: { children: ReactNode }) {
  const { id } = useParams<{ id: string }>();
  const pathname = usePathname();
  const item = useContentItem(id);
  const project = useProject(item.data?.projectId ?? '');
  const c = item.data;
  const progress = useProgress(id, c ? `${c.contentType ?? ''}:${c.status}` : '');
  const steps = progress.data?.steps ?? [];
  const base = `/content/${id}`;

  return (
    <div className="mx-auto max-w-6xl">
      {c ? (
        <header className="mb-6">
          <nav
            aria-label="Breadcrumb"
            className="mb-3 flex items-center gap-1.5 text-sm text-zinc-500"
          >
            <Link href="/projects" className="hover:text-zinc-900 dark:hover:text-white">
              Projects
            </Link>
            <span aria-hidden>/</span>
            <Link
              href={`/projects/${c.projectId}`}
              className="truncate hover:text-zinc-900 dark:hover:text-white"
            >
              {project.data?.name ?? 'Project'}
            </Link>
          </nav>
          <div className="flex flex-wrap items-center gap-3.5">
            <span
              className="grid size-12 shrink-0 place-items-center rounded-2xl text-white shadow-[0_10px_24px_-12px_rgb(16_13_34/0.7)]"
              style={{
                background: `linear-gradient(135deg, ${MODE_INFO[c.mode].from}, ${MODE_INFO[c.mode].to})`,
              }}
            >
              <Icon name={MODE_INFO[c.mode].icon} className="size-6" />
            </span>
            <div className="min-w-0 flex-1">
              <h1 className="truncate font-display text-2xl font-bold tracking-tight sm:text-3xl">
                {c.title}
              </h1>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-zinc-500">{MODE_INFO[c.mode].label}</span>
                <Badge>{STATUS_LABELS[c.status] ?? c.status}</Badge>
                {c.brief.autopilot ? <Badge tone="green">Auto</Badge> : <Badge>Manual</Badge>}
              </div>
            </div>
          </div>
          <nav
            aria-label="Video steps"
            className="relative mt-5 -mb-px flex gap-1 overflow-x-auto border-b border-zinc-200 dark:border-zinc-800"
          >
            {TABS.map((t) => {
              const href = base + t.path;
              const active = t.path ? pathname.startsWith(href) : pathname === base;
              const step = t.step ? steps.find((s) => s.key === t.step) : undefined;
              return (
                <Link
                  key={t.label}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-semibold transition ${
                    active
                      ? 'border-indigo-600 text-indigo-700 dark:border-indigo-400 dark:text-indigo-300'
                      : 'border-transparent text-zinc-500 hover:border-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  <Icon name={t.icon} className="size-4" />
                  {t.label}
                  {step ? (
                    <span
                      className={`size-2 rounded-full ${DOT[step.state].cls}`}
                      title={DOT[step.state].word}
                    >
                      <span className="sr-only">({DOT[step.state].word})</span>
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </nav>
        </header>
      ) : null}
      {children}
    </div>
  );
}
