'use client';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Dialog } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import type { ContentItem } from './types';

/** Auto mode's steps as the owner sees them, and which item statuses belong to each. */
const AUTO_STEPS: { label: string; statuses: string[] }[] = [
  { label: 'Understand the idea', statuses: ['DRAFT', 'CLASSIFIED'] },
  { label: 'Check facts', statuses: ['RESEARCHING', 'VERIFYING', 'READY_FOR_SCRIPT'] },
  { label: 'Write script', statuses: ['SCRIPTED'] },
  { label: 'Voice, photos & video', statuses: ['PRODUCING'] },
  { label: 'Your review', statuses: ['IN_REVIEW', 'APPROVED', 'PUBLISHED'] },
];

const NOW: Record<string, string> = {
  DRAFT: 'Reading your idea…',
  CLASSIFIED: 'Starting the fact-check…',
  RESEARCHING: 'Finding real sources for each fact…',
  VERIFYING: 'Checking each fact against its sources…',
  READY_FOR_SCRIPT: 'Writing the script from the checked facts…',
  SCRIPTED: 'Making a picture for each scene, recording the voice and rendering…',
  PRODUCING: 'Recording the voice and rendering the video…',
  IN_REVIEW: 'Your turn: watch the video and approve it (or edit a scene).',
  APPROVED: 'Approved. Export it or post it.',
  PUBLISHED: 'Posted.',
};

/** The step names the owner sees (GenerationJob types). */
const STEP_NAME: Record<string, string> = {
  CLASSIFY: 'Understanding the idea',
  RESEARCH: 'Finding sources',
  VERIFY: 'Checking the facts',
  SCRIPT: 'Writing the script',
  PRODUCE: 'Making voice and pictures',
  RENDER: 'Rendering',
};
/** Which worker runs each step (to say what may be down when a step never starts). */
const WORKER: Record<string, string> = {
  CLASSIFY: 'content worker',
  RESEARCH: 'content worker',
  SCRIPT: 'content worker',
  VERIFY: 'verification worker',
  PRODUCE: 'video worker',
  RENDER: 'video worker',
};
/** Seconds without any change before the banner says something is slow. */
const SLOW_AFTER = { QUEUED: 180, RUNNING: 600, IDLE: 120 } as const;

const minutes = (sec: number) => `${Math.max(1, Math.round(sec / 60))} minute${Math.round(sec / 60) === 1 ? '' : 's'}`;

/**
 * Taking longer than usual: a step not picked up, a step with no progress, or nothing running at all.
 * Returns what to tell the owner, and whether "Continue automatically" is safe (only with nothing running).
 */
export function slowStep(a: ContentItem['autoActivity']): { text: string; canContinue: boolean } | null {
  if (!a) return null;
  const j = a.job;
  if (j?.status === 'QUEUED' && j.sinceSec >= SLOW_AFTER.QUEUED)
    return {
      text: `“${STEP_NAME[j.type] ?? 'A step'}” has waited ${minutes(j.sinceSec)} to start. If this lasts, the ${WORKER[j.type] ?? 'worker'} may not be running.`,
      canContinue: false,
    };
  if (j?.status === 'RUNNING' && j.sinceSec >= SLOW_AFTER.RUNNING)
    return {
      text: `“${STEP_NAME[j.type] ?? 'A step'}” has shown no progress for ${minutes(j.sinceSec)}. If its worker stopped, auto mode notices within about 10 minutes and says why.`,
      canContinue: false,
    };
  if (!j && a.idleSec >= SLOW_AFTER.IDLE)
    return { text: `Nothing has run for ${minutes(a.idleSec)}. Press “Continue automatically” to carry on.`, canContinue: true };
  return null;
}

/** Banner for auto mode: where it is, why it stopped, and how to continue or switch to manual. */
export function AutoModeBar({ item, onChange }: { item: ContentItem; onChange: () => void }) {
  const toast = useUI((s) => s.toast);
  const [open, setOpen] = useState(false);
  const resume = useMutation({
    mutationFn: (body: { autoPost?: boolean }) => api.post(`/content-items/${item.id}/autopilot`, { safetyConfirmed: true, ...body }),
    onSuccess: () => {
      toast('success', 'Auto mode is on. This page updates by itself.');
      setOpen(false);
      onChange();
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const stop = useMutation({
    mutationFn: () => api.del(`/content-items/${item.id}/autopilot`),
    onSuccess: () => {
      toast('info', 'Switched to manual. You run each step from here.');
      onChange();
    },
    onError: (e) => toast('error', errorText(e)),
  });

  const finished = ['APPROVED', 'PUBLISHED'].includes(item.status);
  if (item.mode !== 'AUTO') {
    if (finished) return null;
    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white px-4 py-2 text-sm">
          <span className="text-muted">Manual mode: you run each step.</span>
          <Button variant="secondary" onClick={() => setOpen(true)}>
            Switch to auto
          </Button>
        </div>
        <SwitchToAutoDialog open={open} onClose={() => setOpen(false)} loading={resume.isPending} onConfirm={(autoPost) => resume.mutate({ autoPost })} />
      </>
    );
  }

  // Fact check off (the default): no "Check facts" step; the script follows the idea directly.
  const steps = item.factCheck
    ? AUTO_STEPS
    : AUTO_STEPS.filter((s) => s.label !== 'Check facts').map((s, i) =>
        i === 0 ? { ...s, statuses: [...s.statuses, 'RESEARCHING', 'VERIFYING', 'READY_FOR_SCRIPT'] } : s,
      );
  const current = steps.findIndex((s) => s.statuses.includes(item.status));
  const nowText = !item.factCheck && ['CLASSIFIED', 'READY_FOR_SCRIPT'].includes(item.status) ? 'Writing the script…' : NOW[item.status];
  const stopped = item.autoStage === 'stopped';
  const job = !stopped && !finished ? item.autoActivity?.job : null;
  const slow = !stopped && !finished && item.status !== 'IN_REVIEW' ? slowStep(item.autoActivity) : null;
  return (
    <section aria-label="Auto mode" className={`rounded-xl border px-4 py-3 ${stopped ? 'border-amber-300 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">
          <span className="mr-2 rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-emerald-700">AUTO</span>
          {stopped ? 'Auto mode paused: it needs you.' : (nowText ?? 'Working…')}
        </p>
        <div className="flex gap-2">
          {(stopped || slow?.canContinue) && (
            <Button loading={resume.isPending} onClick={() => resume.mutate({})}>
              Continue automatically
            </Button>
          )}
          {!finished && (
            <Button variant="ghost" loading={stop.isPending} onClick={() => stop.mutate()}>
              Switch to manual
            </Button>
          )}
        </div>
      </div>
      {stopped && item.autoError && <p className="mt-2 text-sm text-amber-900">{item.autoError}</p>}
      {job && (
        <p className="mt-2 text-sm text-emerald-900" aria-live="polite">
          {STEP_NAME[job.type] ?? 'Working'}
          {job.status === 'QUEUED' ? ': waiting to start' : job.message ? `: ${job.message}` : ''}
          {job.status === 'RUNNING' && job.progress > 0 ? ` (${job.progress}%)` : ''}
        </p>
      )}
      {slow && (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">
          This is taking longer than usual. {slow.text}
        </p>
      )}
      <p className="mt-2 text-xs text-muted">
        You can open any step below and change it — facts, script, photos, timing. Save an edited script or finish the fact check, and auto mode carries on from
        there with a new voice and video.
      </p>
      <ol className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Auto mode progress">
        {steps.map((s, i) => {
          const done = i < current || (finished && i === current);
          const now = i === current && !finished;
          return (
            <li key={s.label} className={`flex items-center gap-1.5 ${done ? 'text-emerald-800' : now ? 'font-semibold text-ink' : 'text-muted'}`}>
              <span aria-hidden="true">{done ? '✓' : now ? (stopped ? '!' : '●') : '○'}</span>
              {s.label}
              <span className="sr-only">{done ? '(done)' : now ? '(now)' : ''}</span>
            </li>
          );
        })}
      </ol>
      {!stopped && current < steps.length - 1 && (
        <p className="mt-2 text-xs text-muted">
          {item.factCheck
            ? 'Only facts backed by real sources are used. Nothing is posted until you approve.'
            : 'The AI writes the facts in its own words (well-known facts only). Nothing is posted until you approve.'}
        </p>
      )}
    </section>
  );
}

export function SwitchToAutoDialog({
  open,
  onClose,
  onConfirm,
  loading,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: (autoPost: boolean) => void;
  loading: boolean;
}) {
  const [safe, setSafe] = useState(false);
  const [autoPost, setAutoPost] = useState(true);
  return (
    <Dialog
      open={open}
      title="Let auto mode finish this video?"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!safe} loading={loading} onClick={() => onConfirm(autoPost)}>
            Turn on auto mode
          </Button>
        </>
      }
    >
      <div className="mt-3 space-y-3 text-sm">
        <p className="text-muted">
          It picks up from where this video is now: facts backed by sources are kept (others are left out), then the script, voice, photos and video are made.
          It stops for your review.
        </p>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={safe} onChange={(e) => setSafe(e.target.checked)} />
          <span>I confirm this video is safe, suits its audience, is original, and I have the rights to any media I add.</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={autoPost} onChange={(e) => setAutoPost(e.target.checked)} />
          <span>After I approve, offer to post it to all my linked social accounts.</span>
        </label>
      </div>
    </Dialog>
  );
}
