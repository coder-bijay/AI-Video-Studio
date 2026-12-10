'use client';

import Link from 'next/link';
import { buttonClass } from '@/components/ui/button';
import { Icon } from '@/components/ui/icons';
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
        className={`flex h-full gap-2 rounded-xl border p-3 text-left transition hover:shadow-sm focus-visible:outline-2 focus-visible:outline-indigo-600 ${s.box} ${
          current ? 'ring-2 ring-indigo-500/60' : ''
        }`}
      >
        <span
          aria-hidden
          className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${s.dot}`}
        >
          {step.state === 'done' ? (
            <Icon name="check" className="size-3" strokeWidth={3} />
          ) : (
            s.icon || n
          )}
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
      <div
        className="mb-3 flex flex-wrap items-center gap-3 rounded-2xl bg-ink-900 bg-[radial-gradient(70%_140%_at_100%_0%,rgb(255_92_138/0.3),transparent_60%)] px-4 py-3 text-white"
        aria-live="polite"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/10">
          <Icon name={next ? 'sparkles' : 'check'} className="size-4 text-sun" />
        </span>
        <p className="min-w-0 flex-1 text-sm">
          {next ? (
            <>
              <span className="font-semibold">Next: {next.label}</span>
              <span className="block text-indigo-100/75">{next.detail}</span>
            </>
          ) : (
            <span className="font-semibold">Every step is done.</span>
          )}
        </p>
        {next ? (
          <Link
            href={href(itemId, next.key)}
            className={buttonClass(
              'primary',
              'bg-white! text-ink-950! shadow-none! hover:bg-indigo-50!',
            )}
          >
            Go to {next.label.toLowerCase()}
          </Link>
        ) : null}
      </div>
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
