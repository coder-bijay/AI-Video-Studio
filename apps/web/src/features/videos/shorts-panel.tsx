'use client';

import { ApiError } from '@uvs/api-client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorState, LoadingState, Spinner } from '@/components/ui/states';
import { isActive } from '@/lib/jobs';
import { type ShortView, useShortActions, useShorts, type VideoDetail } from './api';
import { longestFit, rangeSeconds, SHORT_MAX_SECONDS } from './short-range';

const input =
  'mt-1 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';
const link = 'text-indigo-700 hover:underline dark:text-indigo-300';
const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** Cut vertical Shorts from whole scenes of a finished video (Phase 25). */
export function ShortsPanel({ video }: { video: VideoDetail }) {
  const shorts = useShorts(video.id);
  const { create, stop, remove } = useShortActions(video.id);
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(() => longestFit(video.scenes, 1));
  const [title, setTitle] = useState('');
  const seconds = rangeSeconds(video.scenes, from, to);
  const tooLong = seconds !== null && seconds > SHORT_MAX_SECONDS;
  const busy = shorts.data?.some((s) => isActive(s.job)) ?? false;
  const failure = create.error ?? stop.error ?? remove.error;
  const headingId = `shorts-${video.id}`;
  const options = video.scenes.map((s, i) => (
    <option key={s.index} value={i + 1}>
      {i + 1}. {(s.onScreenText || s.narration || s.kind.toLowerCase()).slice(0, 40)}
    </option>
  ));

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-3 border-t border-zinc-200 p-3 text-sm dark:border-zinc-800"
    >
      <div>
        <h3 id={headingId} className="font-medium">
          Shorts
        </h3>
        <p className="text-xs text-zinc-500">
          Cut a vertical clip of up to {SHORT_MAX_SECONDS} seconds from whole scenes, to download
          and post yourself. This video and its approval stay as they are.
        </p>
      </div>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ fromScene: from, toScene: to, title });
        }}
      >
        <label className="flex min-w-0 flex-col text-xs text-zinc-500">
          First scene
          <select
            value={from}
            className={`max-w-full ${input}`}
            onChange={(e) => {
              const next = Number(e.target.value);
              setFrom(next);
              setTo(longestFit(video.scenes, next));
            }}
          >
            {options}
          </select>
        </label>
        <label className="flex min-w-0 flex-col text-xs text-zinc-500">
          Last scene
          <select
            value={to}
            className={`max-w-full ${input}`}
            onChange={(e) => {
              setTo(Number(e.target.value));
            }}
          >
            {options.slice(from - 1)}
          </select>
        </label>
        <label className="flex min-w-0 flex-col text-xs text-zinc-500">
          Title at the top (optional)
          <input
            value={title}
            maxLength={60}
            className={`max-w-full ${input}`}
            onChange={(e) => {
              setTitle(e.target.value);
            }}
          />
        </label>
        <Button type="submit" disabled={create.isPending || busy || tooLong || seconds === null}>
          Make Short
        </Button>
      </form>
      <p
        aria-live="polite"
        className={`text-xs ${tooLong ? 'text-red-700 dark:text-red-300' : 'text-zinc-500'}`}
      >
        {seconds === null
          ? 'The scene times of this video are not known.'
          : tooLong
            ? `These scenes last ${String(Math.ceil(seconds))} seconds. Choose fewer.`
            : `About ${String(Math.round(seconds))} seconds.`}
      </p>
      {failure ? (
        <p role="alert" className="text-red-700 dark:text-red-300">
          {errText(failure, 'That did not work. Try again.')}
        </p>
      ) : null}
      {shorts.isPending ? (
        <LoadingState label="Loading Shorts" />
      ) : shorts.isError ? (
        <ErrorState
          message={errText(shorts.error, 'Could not load the Shorts.')}
          onRetry={() => void shorts.refetch()}
        />
      ) : shorts.data.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shorts.data.map((s) => (
            <ShortCard
              key={s.id}
              short={s}
              pending={stop.isPending || remove.isPending}
              onStop={(jobId) => {
                stop.mutate(jobId);
              }}
              onDelete={() => {
                remove.mutate(s.id);
              }}
            />
          ))}
        </ul>
      ) : (
        <p className="text-xs text-zinc-500">No Shorts yet.</p>
      )}
    </section>
  );
}

function ShortCard({
  short: s,
  pending,
  onStop,
  onDelete,
}: {
  short: ShortView;
  pending: boolean;
  onStop: (jobId: string) => void;
  onDelete: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const active = isActive(s.job);
  const scenes =
    s.fromScene === s.toScene
      ? `Scene ${String(s.fromScene)}`
      : `Scenes ${String(s.fromScene)}–${String(s.toScene)}`;
  const label = s.title || scenes;
  return (
    <li className="space-y-2 rounded-lg border border-zinc-200 p-2 dark:border-zinc-800">
      <p className="break-words font-medium">{label}</p>
      <p className="text-xs text-zinc-500">
        {scenes} · {Math.round(s.endSec - s.startSec)} s
      </p>
      {s.videoUrl ? (
        <video
          controls
          preload="metadata"
          src={s.videoUrl}
          aria-label={`Short: ${label}`}
          className="max-h-80 w-full rounded bg-black"
        />
      ) : active ? (
        <Spinner label={`Making it (${String(s.job?.progress ?? 0)}%)`} />
      ) : (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {s.job?.status === 'CANCELLED'
            ? 'Stopped.'
            : (s.job?.error ?? 'The file is no longer available.')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {s.downloadUrl ? (
          <a href={s.downloadUrl} className={link}>
            Download
          </a>
        ) : null}
        {active && s.job ? (
          <button
            type="button"
            disabled={pending}
            className={link}
            onClick={() => {
              if (s.job) onStop(s.job.id);
            }}
          >
            Stop
          </button>
        ) : (
          <button
            type="button"
            disabled={pending}
            aria-label={confirming ? `Really delete ${label}` : `Delete ${label}`}
            className="text-red-700 hover:underline dark:text-red-300"
            onBlur={() => {
              setConfirming(false);
            }}
            onClick={() => {
              if (confirming) onDelete();
              else setConfirming(true);
            }}
          >
            {confirming ? 'Really delete?' : 'Delete'}
          </button>
        )}
      </div>
    </li>
  );
}
