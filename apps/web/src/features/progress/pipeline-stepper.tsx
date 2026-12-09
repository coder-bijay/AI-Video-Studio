'use client';

import Link from 'next/link';
import { type ProgressStep, type StepKey, type StepState, useProgress } from './api';

const STATE: Record<StepState, { icon: string; word: string; box: string; dot: string }> = {
  done: {
    icon: '✓',
    word: 'Done',
    box: 'border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40',
    dot: 'bg-emerald-600 text-white',
  },
  working: {
    icon: '…',
    word: 'Running',
    box: 'border-indigo-300 bg-indigo-50 dark:border-indigo-800 dark:bg-indigo-950/40',
    dot: 'bg-indigo-600 text-white motion-safe:animate-pulse',
  },
  blocked: {
    icon: '!',
    word: 'Needs you',
    box: 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40',
    dot: 'bg-amber-500 text-white',
  },
  todo: {
    icon: '',
    word: 'To do',
    box: 'border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900',
    dot: 'border border-zinc-300 bg-white text-zinc-500 dark:border-zinc-600 dark:bg-zinc-900',
  },
  skipped: {
    icon: '–',
    word: 'Not needed',
    box: 'border-dashed border-zinc-200 bg-transparent text-zinc-500 dark:border-zinc-800',
    dot: 'bg-zinc-200 text-zinc-500 dark:bg-zinc-800',
  },
};

/** Where each step is done. Research and verification live on the item page itself. */
const href = (itemId: string, key: StepKey) =>
  ({
    research: '#research-heading',
    verify: '#verification-heading',
    script: `/content/${itemId}/script`,
    media: `/content/${itemId}/media`,
    video: `/content/${itemId}/video`,
    review: `/content/${itemId}/review`,
    publish: `/content/${itemId}/review`,
  })[key];

function Step({
  itemId,
  step,
  n,
  current,
}: {
  itemId: string;
  step: ProgressStep;
  n: number;
  current: boolean;
}) {
  const s = STATE[step.state];
  return (
    <li aria-current={current ? 'step' : undefined}>
      <Link
        href={href(itemId, step.key)}
        className={`flex h-full gap-2 rounded-lg border p-2.5 text-left transition hover:shadow-sm focus-visible:outline-2 focus-visible:outline-indigo-600 ${s.box} ${
          current ? 'ring-2 ring-indigo-500/60' : ''
        }`}
      >
        <span
          aria-hidden
          className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${s.dot}`}
        >
          {s.icon || n}
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-medium">
            {step.label}
            <span className="sr-only">: {s.word}.</span>
          </span>
          <span className="block text-xs break-words text-zinc-600 dark:text-zinc-400">
            {step.detail}
          </span>
        </span>
      </Link>
    </li>
  );
}

/** The item's journey from research to publishing, with the next step highlighted. */
export function PipelineStepper({ itemId, stamp }: { itemId: string; stamp?: string }) {
  const p = useProgress(itemId, stamp);
  if (!p.data) return null;
  const next = p.data.steps.find((s) => s.key === p.data.current);
  return (
    <nav aria-label="Progress" className="mb-6">
      <p className="mb-2 text-sm text-zinc-600 dark:text-zinc-400" aria-live="polite">
        {next ? (
          <>
            <span className="font-medium text-zinc-900 dark:text-zinc-100">Next: </span>
            {next.label} — {next.detail}
          </>
        ) : (
          'Every step is done.'
        )}
      </p>
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {p.data.steps.map((step, i) => (
          <Step
            key={step.key}
            itemId={itemId}
            step={step}
            n={i + 1}
            current={step.key === p.data.current}
          />
        ))}
      </ol>
    </nav>
  );
}
