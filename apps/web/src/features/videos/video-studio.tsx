'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@uvs/api-client';
import {
  formatsForPlatforms,
  OUTPUT_PRESET_LABELS,
  PLATFORM_TARGETS,
  type PlatformTarget,
} from '@uvs/validation';
import type { Language } from '@uvs/shared-types';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClass } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState, Spinner } from '@/components/ui/states';
import { useLiveJob } from '@/lib/jobs';
import { API_BASE_URL } from '@/lib/api';
import { formatDate, LANGUAGE_LABELS } from '@/lib/labels';
import { type MediaPlan, useMediaPlan } from '@/features/media/api';
import { useContentItem, useProject, useSaveProjectWatermark } from '@/features/projects/api';
import { ShortsPanel } from './shorts-panel';
import { initialWatermark, WatermarkField, watermarkFor } from './watermark-field';
import { useScripts, useVersions } from '@/features/scripts/api';
import {
  type RenderMode,
  type SceneMode,
  useCancelRender,
  useRender,
  useRenderOptions,
  useVideo,
  type VideoDetail,
  useVideos,
  type VideoView,
  videoKeys,
} from './api';

const input =
  'rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';
const MODES: { value: RenderMode; label: string; hint: string }[] = [
  {
    value: 'TEMPLATE',
    label: 'Template motion',
    hint: 'Pan and zoom over each visual, with titles, text and transitions.',
  },
  {
    value: 'AI_ANIMATION',
    label: 'AI animation',
    hint: 'Each still is animated by an image-to-video model.',
  },
  { value: 'HYBRID', label: 'Hybrid', hint: 'Choose per scene.' },
];
const STATUS_TONE = {
  QUEUED: 'neutral',
  RENDERING: 'indigo',
  READY: 'green',
  FAILED: 'red',
} as const;
export const REVIEW_LABEL = {
  NOT_READY: 'Not ready',
  PENDING: 'Awaiting review',
  APPROVED: 'Approved',
  REJECTED: 'Changes requested',
  SUPERSEDED: 'Superseded',
} as const;
export const REVIEW_TONE = {
  NOT_READY: 'neutral',
  PENDING: 'amber',
  APPROVED: 'green',
  REJECTED: 'red',
  SUPERSEDED: 'neutral',
} as const;
const PRESET_LABEL: Record<string, string> = OUTPUT_PRESET_LABELS;
const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

interface IncompleteDetails {
  missing?: { scene: number; role: string }[];
}

export function VideoStudio({ itemId }: { itemId: string }) {
  const scripts = useScripts(itemId);
  const [lang, setLang] = useState<Language | null>(null);
  if (scripts.isPending) return <LoadingState label="Loading" />;
  if (scripts.isError) return <ErrorState message="Could not load scripts." />;
  const current = scripts.data.scripts.find((s) => s.language === lang) ?? scripts.data.scripts[0];
  return (
    <div className="space-y-6">
      {current ? (
        <>
          {scripts.data.scripts.length > 1 ? (
            <div role="tablist" aria-label="Language" className="flex gap-2">
              {scripts.data.scripts.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={s.id === current.id}
                  onClick={() => {
                    setLang(s.language);
                  }}
                  className={`rounded-md px-3 py-1.5 text-sm ${s.id === current.id ? 'bg-indigo-600 text-white' : 'border border-zinc-300 dark:border-zinc-700'}`}
                >
                  {LANGUAGE_LABELS[s.language]}
                </button>
              ))}
            </div>
          ) : null}
          <RenderPanel key={current.id} itemId={itemId} scriptId={current.id} />
        </>
      ) : (
        <EmptyState
          icon="clipboard"
          title="Write a script first"
          description="Videos are rendered from a script version and its media."
          action={
            <Link href={`/content/${itemId}/script`} className={buttonClass()}>
              Write the script
            </Link>
          }
        />
      )}
      <Revisions itemId={itemId} />
    </div>
  );
}

function RenderPanel({ itemId, scriptId }: { itemId: string; scriptId: string }) {
  const versions = useVersions(scriptId);
  const [versionId, setVersionId] = useState<string | null>(null);
  const id = versionId ?? versions.data?.[0]?.id ?? null;
  const plan = useMediaPlan(id);
  if (versions.isPending || (id && plan.isPending)) return <LoadingState />;
  // Never leave the page blank: say what is missing or what the server answered.
  if (versions.isError)
    return (
      <ErrorState
        message={errText(versions.error, 'Could not load the script versions.')}
        onRetry={() => void versions.refetch()}
      />
    );
  if (!id)
    return (
      <EmptyState
        icon="clipboard"
        title="No script version yet"
        description="Write or save a script version first."
      />
    );
  if (plan.isError || !plan.data)
    return (
      <ErrorState
        title="Could not load the scenes and media for rendering"
        message={errText(plan.error, 'Try again, or open the Media step to check the scenes.')}
        onRetry={() => void plan.refetch()}
      />
    );
  return (
    <section
      aria-labelledby="render-h"
      className="space-y-4 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="render-h" className="font-semibold">
          New render
        </h2>
        <label className="flex flex-col text-xs text-zinc-500">
          Script version
          <select
            value={id}
            onChange={(e) => {
              setVersionId(e.target.value);
            }}
            className={`mt-1 ${input}`}
          >
            {versions.data.map((v) => (
              <option key={v.id} value={v.id}>
                v{v.version}
                {v.traceable ? '' : ' · has blocking issues'}
              </option>
            ))}
          </select>
        </label>
      </div>
      <RenderForm key={id} itemId={itemId} versionId={id} plan={plan.data} />
    </section>
  );
}

function Timeline({
  plan,
  modes,
  onMode,
}: {
  plan: MediaPlan;
  modes: SceneMode[] | null;
  onMode: (i: number, m: SceneMode) => void;
}) {
  const total =
    plan.scenes.reduce((n, s) => n + Math.max(s.durationSec, s.voice?.durationSec ?? 0), 0) || 1;
  return (
    <div>
      <p className="mb-1 text-xs text-zinc-500">
        Timeline (about {Math.round(total)} s; scenes stretch to fit their narration)
      </p>
      <ol
        className="flex w-full overflow-hidden rounded border border-zinc-200 dark:border-zinc-800"
        aria-label="Scene timeline"
      >
        {plan.scenes.map((s, i) => {
          const len = Math.max(s.durationSec, s.voice?.durationSec ?? 0);
          const ready = !!s.visual && (!s.narration.trim() || !!s.voice);
          return (
            <li
              key={s.index}
              style={{ flexGrow: len, flexBasis: 0 }}
              className={`min-w-0 border-r border-zinc-200 p-1.5 text-xs last:border-r-0 dark:border-zinc-800 ${ready ? 'bg-white dark:bg-zinc-900' : 'bg-amber-50 dark:bg-amber-950'}`}
            >
              <p className="truncate font-medium">
                {i + 1}. {s.kind.toLowerCase()}
              </p>
              <p className="text-zinc-500">{len.toFixed(1)} s</p>
              {s.sfx || (s.shade && s.shade !== 'NONE') ? (
                <p className="truncate text-zinc-500">
                  {[
                    s.sfx?.toLowerCase(),
                    s.shade && s.shade !== 'NONE' ? s.shade.toLowerCase() : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              ) : null}
              {ready ? null : <p className="text-amber-800 dark:text-amber-200">Media missing</p>}
              {modes ? (
                <select
                  aria-label={`Scene ${String(i + 1)} mode`}
                  value={modes[i]}
                  onChange={(e) => {
                    onMode(i, e.target.value as SceneMode);
                  }}
                  className="mt-1 w-full rounded border border-zinc-300 bg-white px-1 py-0.5 text-xs dark:border-zinc-700 dark:bg-zinc-900"
                >
                  <option value="TEMPLATE">Template</option>
                  <option value="AI_ANIMATION">AI</option>
                </select>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function RenderForm({
  itemId,
  versionId,
  plan,
}: {
  itemId: string;
  versionId: string;
  plan: MediaPlan;
}) {
  const options = useRenderOptions();
  const render = useRender(itemId, versionId);
  const [mode, setMode] = useState<RenderMode>('TEMPLATE');
  const [sceneModes, setSceneModes] = useState<SceneMode[]>(plan.scenes.map(() => 'TEMPLATE'));
  const [output, setOutput] = useState('portrait-1080');
  const [extraOutputs, setExtras] = useState<string[]>([]);
  const [platforms, setPlatforms] = useState<PlatformTarget[]>([]);
  const [fps, setFps] = useState(30);
  const [burnSubtitles, setBurn] = useState(true);
  const [highlightWords, setHighlight] = useState(true);
  const [showTitle, setTitle] = useState(true);
  const [music, setMusic] = useState(true);
  const [musicVolume, setMusicVolume] = useState(35);
  const [soundEffects, setSfx] = useState(true);
  const canSing = plan.mode === 'KIDS_RHYME';
  const [song, setSong] = useState(false);
  const [mark, setMark] = useState(initialWatermark);
  const [markError, setMarkError] = useState<string | null>(null);
  const item = useContentItem(itemId);
  const project = useProject(item.data?.projectId ?? '');
  const saveDefault = useSaveProjectWatermark();
  if (options.isPending) return <LoadingState />;
  if (options.isError) return <ErrorState message="Could not load render options." />;
  const o = options.data;
  const details =
    render.error instanceof ApiError
      ? (render.error.details as IncompleteDetails | undefined)
      : undefined;

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const watermark = watermarkFor(mark);
        if (watermark && 'error' in watermark) {
          setMarkError(watermark.error);
          return;
        }
        setMarkError(null);
        const projectId = item.data?.projectId;
        if (mark.saveAsDefault && watermark !== undefined && projectId)
          saveDefault.mutate({ projectId, watermark });
        render.mutate({
          ...(watermark !== undefined ? { watermark } : {}),
          mode,
          ...(mode === 'HYBRID' ? { sceneModes } : {}),
          output,
          extraOutputs,
          fps,
          burnSubtitles,
          highlightWords: burnSubtitles && highlightWords,
          showTitle,
          music,
          musicVolume: musicVolume / 100,
          soundEffects,
          song: canSing && song,
        });
      }}
    >
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Production mode</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {MODES.map((m) => {
            const unavailable = m.value === 'AI_ANIMATION' && !o.aiAnimation;
            return (
              <label
                key={m.value}
                className={`flex cursor-pointer gap-2 rounded-md border p-3 text-sm ${mode === m.value ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950' : 'border-zinc-200 dark:border-zinc-800'} ${unavailable ? 'opacity-60' : ''}`}
              >
                <input
                  type="radio"
                  name="mode"
                  value={m.value}
                  checked={mode === m.value}
                  disabled={unavailable}
                  onChange={() => {
                    setMode(m.value);
                  }}
                />
                <span>
                  <span className="font-medium">{m.label}</span>
                  <span className="block text-xs text-zinc-500">
                    {unavailable ? 'No image-to-video provider is configured.' : m.hint}
                    {m.value !== 'TEMPLATE' && o.aiAnimationProvider === 'mock'
                      ? ' (placeholder animation)'
                      : m.value !== 'TEMPLATE' && o.aiAnimationProvider === 'free'
                        ? ' (free living-picture motion)'
                        : m.value !== 'TEMPLATE' && o.aiAnimationProvider === 'gemini'
                          ? ' (Google video, billed per second)'
                          : ''}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <Timeline
        plan={plan}
        modes={mode === 'HYBRID' ? sceneModes : null}
        onMode={(i, m) => {
          setSceneModes(sceneModes.map((x, n) => (n === i ? m : x)));
        }}
      />

      <fieldset className="text-xs text-zinc-500">
        <legend>Made for (sets the frames below; one render, approved together)</legend>
        <div className="mt-1 flex flex-wrap gap-3">
          {(Object.keys(PLATFORM_TARGETS) as PlatformTarget[]).map((t) => (
            <label key={t} className="flex items-center gap-1 text-zinc-700 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={platforms.includes(t)}
                onChange={(e) => {
                  const next = e.target.checked
                    ? [...platforms, t]
                    : platforms.filter((x) => x !== t);
                  setPlatforms(next);
                  const f = formatsForPlatforms(next);
                  if (f) {
                    setOutput(f.output);
                    setExtras(f.extraOutputs);
                  }
                }}
              />
              {PLATFORM_TARGETS[t].label}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col text-xs text-zinc-500">
          Output
          <select
            value={output}
            onChange={(e) => {
              setOutput(e.target.value);
              setExtras(extraOutputs.filter((x) => x !== e.target.value));
            }}
            className={`mt-1 ${input}`}
          >
            {Object.keys(o.outputs).map((k) => (
              <option key={k} value={k}>
                {PRESET_LABEL[k] ?? k}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="text-xs text-zinc-500">
          <legend>Also render (same revision, approved together)</legend>
          <div className="mt-1 flex flex-wrap gap-3">
            {Object.keys(o.outputs)
              .filter((k) => k !== output)
              .map((k) => (
                <label key={k} className="flex items-center gap-1 text-zinc-700 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={extraOutputs.includes(k)}
                    onChange={(e) => {
                      setExtras(
                        e.target.checked
                          ? [...extraOutputs, k]
                          : extraOutputs.filter((x) => x !== k),
                      );
                    }}
                  />
                  {PRESET_LABEL[k] ?? k}
                </label>
              ))}
          </div>
        </fieldset>
        <label className="flex flex-col text-xs text-zinc-500">
          Frame rate
          <select
            value={fps}
            onChange={(e) => {
              setFps(Number(e.target.value));
            }}
            className={`mt-1 ${input}`}
          >
            {o.fps.map((f) => (
              <option key={f} value={f}>
                {f} fps
              </option>
            ))}
          </select>
        </label>
        <label className="inline-flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={burnSubtitles}
            onChange={(e) => {
              setBurn(e.target.checked);
            }}
          />
          Burn in subtitles
        </label>
        {burnSubtitles ? (
          <label className="inline-flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={highlightWords}
              onChange={(e) => {
                setHighlight(e.target.checked);
              }}
            />
            Highlight words as they are spoken
          </label>
        ) : null}
        <label className="inline-flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={showTitle}
            onChange={(e) => {
              setTitle(e.target.checked);
            }}
          />
          Title card
        </label>
        <label className="inline-flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={music}
            onChange={(e) => {
              setMusic(e.target.checked);
            }}
          />
          Background music{plan.music ? ` (${plan.music.toLowerCase()})` : ' (none in script)'}
        </label>
        {music ? (
          <label className="flex flex-col text-xs text-zinc-500">
            Music level {musicVolume}%
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={musicVolume}
              onChange={(e) => {
                setMusicVolume(Number(e.target.value));
              }}
              className="mt-1 w-32"
              aria-label="Music level"
            />
          </label>
        ) : null}
        <label className="inline-flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={soundEffects}
            onChange={(e) => {
              setSfx(e.target.checked);
            }}
          />
          Sound effects
        </label>
      </div>

      {canSing ? (
        <label className="flex items-start gap-2 rounded-lg border border-fuchsia-200 bg-fuchsia-50 p-3 text-sm dark:border-fuchsia-900 dark:bg-fuchsia-950/40">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={song}
            onChange={(e) => {
              setSong(e.target.checked);
            }}
          />
          <span>
            <span className="font-semibold">Sing it</span>
            <span className="block text-zinc-600 dark:text-zinc-400">
              The rhyme is sung on the beat over original nursery music, with meows and claps, and
              the lyrics light up word by word. Each scene lasts as long as its part of the song.
              Replaces the voice-over, music and effects above.
            </span>
          </span>
        </label>
      ) : null}

      <WatermarkField
        value={mark}
        onChange={setMark}
        projectDefault={project.data?.settings.watermark}
      />
      {markError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {markError}
        </p>
      ) : null}
      {saveDefault.isError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {saveDefault.error instanceof ApiError
            ? saveDefault.error.message
            : 'Could not save the project default.'}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={render.isPending || !plan.traceable}>
          Render new revision
        </Button>
        <span className="text-xs text-zinc-500">
          Each render is a new revision; earlier ones are kept unchanged.
        </span>
      </div>
      {render.isError ? (
        <div role="alert" className="text-sm text-red-700 dark:text-red-300">
          <p>
            {render.error instanceof ApiError
              ? render.error.message
              : 'Could not start the render.'}
          </p>
          {details?.missing?.length ? (
            <p>
              Missing:{' '}
              {details.missing
                .map(
                  (m) => `scene ${String(m.scene)} ${m.role === 'VOICE' ? 'narration' : 'visual'}`,
                )
                .join(', ')}
              .{' '}
              <Link href={`/content/${itemId}/media`} className="underline">
                Open Media Studio
              </Link>
            </p>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}

function Revisions({ itemId }: { itemId: string }) {
  const qc = useQueryClient();
  const videos = useVideos(itemId);
  const [open, setOpen] = useState<string | null>(null);
  if (videos.isPending) return <LoadingState label="Loading renders" />;
  if (videos.isError)
    return (
      <ErrorState
        message={errText(videos.error, 'Could not load renders.')}
        onRetry={() => void videos.refetch()}
      />
    );
  if (!videos.data.length)
    return (
      <p className="text-sm text-zinc-500">
        No video has been rendered for this content yet. Press Render above to make one.
      </p>
    );
  const openId = open ?? videos.data[0]?.id ?? null;
  return (
    <section aria-labelledby="revisions-h" className="space-y-3">
      <h2 id="revisions-h" className="font-semibold">
        Revisions
      </h2>
      <ul className="space-y-2">
        {videos.data.map((v) => (
          <RevisionRow
            key={v.id}
            video={v}
            open={v.id === openId}
            onOpen={() => {
              setOpen(v.id);
            }}
            onDone={() => {
              void qc.invalidateQueries({ queryKey: videoKeys.list(itemId) });
              void qc.invalidateQueries({ queryKey: videoKeys.detail(v.id) });
            }}
          />
        ))}
      </ul>
    </section>
  );
}

function RevisionRow({
  video,
  open,
  onOpen,
  onDone,
}: {
  video: VideoView;
  open: boolean;
  onOpen: () => void;
  onDone: () => void;
}) {
  const job = useLiveJob(video.job, onDone);
  const cancel = useCancelRender(video.contentItemId, video.id);
  const running = job?.status === 'QUEUED' || job?.status === 'RUNNING';
  return (
    <li className="rounded-xl border border-zinc-200 dark:border-zinc-800">
      {running ? (
        <div className="flex flex-wrap items-center gap-3 px-3 pt-3 text-sm">
          <Button
            variant="secondary"
            disabled={cancel.isPending}
            onClick={() => {
              cancel.mutate(job.id);
            }}
          >
            Stop render
          </Button>
          {cancel.isError ? (
            <span role="alert" className="text-red-700 dark:text-red-300">
              {errText(cancel.error, 'Could not stop it.')}
            </span>
          ) : null}
        </div>
      ) : null}
      <button
        type="button"
        onClick={onOpen}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center gap-2 p-3 text-left text-sm"
      >
        <span className="font-medium">Revision {video.revision}</span>
        <Badge tone={STATUS_TONE[video.status]}>{video.status.toLowerCase()}</Badge>
        <span className="text-zinc-500">
          {MODES.find((m) => m.value === video.mode)?.label} · {video.settings.width}×
          {video.settings.height} · {video.settings.fps} fps · {formatDate(video.createdAt)}
          {video.durationSec ? ` · ${video.durationSec.toFixed(1)} s` : ''}
        </span>
        {video.status === 'READY' ? (
          <Badge tone={REVIEW_TONE[video.review.state]}>{REVIEW_LABEL[video.review.state]}</Badge>
        ) : null}
        {running ? <Spinner label={`Rendering (${String(job.progress)}%)`} /> : null}
      </button>
      {open ? <RevisionDetail id={video.id} /> : null}
    </li>
  );
}

function RevisionDetail({ id }: { id: string }) {
  const v = useVideo(id);
  if (v.isPending) return <LoadingState />;
  if (v.isError)
    return (
      <ErrorState
        message={errText(v.error, 'Could not load this revision.')}
        onRetry={() => void v.refetch()}
      />
    );
  const d = v.data;
  return (
    <>
      <div className="grid grid-cols-1 gap-4 border-t border-zinc-200 p-3 md:grid-cols-[minmax(0,20rem)_1fr] dark:border-zinc-800">
        <div>
          <VideoPlayer video={d} />
          <div className="mt-2 flex flex-wrap gap-3 text-sm">
            {d.status === 'READY' ? (
              <Link
                href={`/content/${d.contentItemId}/review?video=${d.id}`}
                className="text-indigo-700 hover:underline dark:text-indigo-300"
              >
                Review and approve
              </Link>
            ) : null}
            {d.status === 'READY' && !d.downloadUrl ? (
              <span className="text-amber-700 dark:text-amber-300">
                The video file is not available for download right now. Reload the page to try
                again.
              </span>
            ) : null}
            {d.downloadUrl ? (
              <a
                href={d.downloadUrl}
                className="text-indigo-700 hover:underline dark:text-indigo-300"
              >
                Download MP4
              </a>
            ) : null}
            {d.thumbnailDownloadUrl ? (
              <a
                href={d.thumbnailDownloadUrl}
                className="text-indigo-700 hover:underline dark:text-indigo-300"
              >
                Download thumbnail
              </a>
            ) : null}
            {d.formats?.map((f) => (
              <a
                key={f.preset}
                href={f.downloadUrl}
                className="text-indigo-700 hover:underline dark:text-indigo-300"
              >
                Download {PRESET_LABEL[f.preset] ?? f.preset}
              </a>
            ))}
            {d.subtitlesUrl ? (
              <a
                href={d.subtitlesUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-indigo-700 hover:underline dark:text-indigo-300"
              >
                Subtitles (WebVTT)
              </a>
            ) : null}
            {d.subtitlesUrl ? (
              <a
                href={`${API_BASE_URL}/videos/${d.id}/subtitles.srt`}
                download
                className="text-indigo-700 hover:underline dark:text-indigo-300"
              >
                Subtitles (SRT)
              </a>
            ) : null}
          </div>
        </div>
        <div className="space-y-3 text-sm">
          {d.validation ? (
            <div>
              <h3 className="mb-1 font-medium">
                Technical checks{' '}
                {d.validation.passed ? (
                  <Badge tone="green">passed</Badge>
                ) : (
                  <Badge tone="red">failed</Badge>
                )}
              </h3>
              <ul className="space-y-0.5 text-xs">
                {d.validation.checks.map((c) => (
                  <li key={c.name}>
                    <span aria-hidden>{c.passed ? '✓' : '✗'}</span>{' '}
                    <span className="sr-only">{c.passed ? 'Passed:' : 'Failed:'}</span>
                    <span className="font-medium">{c.name}</span> —{' '}
                    <span className="break-all text-zinc-500">{c.detail}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {d.validation?.notes?.length ? (
            <div
              role="note"
              className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
            >
              <p className="font-medium">Changed during the render</p>
              <ul className="list-disc pl-4">
                {d.validation.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {d.checksum ? (
            <p className="text-xs text-zinc-500">
              SHA-256 <code className="break-all">{d.checksum}</code>
            </p>
          ) : null}
          <div>
            <h3 className="mb-1 font-medium">Scenes</h3>
            <ol className="space-y-1 text-xs">
              {d.scenes.map((s) => (
                <li key={s.index} className="flex gap-2">
                  <span className="w-16 shrink-0 text-zinc-500">
                    {s.startSec !== null ? `${s.startSec.toFixed(1)} s` : `#${String(s.index + 1)}`}
                  </span>
                  <span className="w-20 shrink-0">
                    {s.mode === 'AI_ANIMATION' ? 'AI' : 'Template'}
                  </span>
                  <span className="w-14 shrink-0 text-zinc-500">{s.transition.toLowerCase()}</span>
                  <span className="min-w-0 truncate">{s.narration}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
      {d.status === 'READY' ? <ShortsPanel video={d} /> : null}
    </>
  );
}

export function VideoPlayer({ video: d }: { video: VideoDetail }) {
  const portrait = d.settings.height > d.settings.width;
  return (
    <>
      {d.videoUrl ? (
        <video
          controls
          preload="metadata"
          poster={d.posterUrl ?? undefined}
          crossOrigin="anonymous"
          className={`w-full rounded bg-black ${portrait ? 'max-h-[70vh]' : ''}`}
          aria-label={`Revision ${String(d.revision)}`}
        >
          <source src={d.videoUrl} type="video/mp4" />
          {d.subtitlesUrl && !d.settings.burnSubtitles ? (
            <track
              kind="subtitles"
              src={d.subtitlesUrl}
              srcLang={d.language}
              label={d.language}
              default
            />
          ) : null}
        </video>
      ) : d.status === 'FAILED' ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200"
        >
          {d.error ?? 'The render failed.'}
        </p>
      ) : (
        <div className="flex aspect-[9/16] items-center justify-center rounded bg-zinc-100 text-sm text-zinc-500 dark:bg-zinc-800">
          Not rendered yet
        </div>
      )}
      {d.thumbnailUrl ? (
        <figure className="mt-3 flex items-start gap-3 text-xs text-zinc-500">
          <a href={d.thumbnailUrl} target="_blank" rel="noopener noreferrer" className="shrink-0">
            {/* A short-lived signed URL, shown as-is (like the review page's frames). */}
            <img
              src={d.thumbnailUrl}
              alt={`Thumbnail for revision ${String(d.revision)}`}
              className={`rounded border border-zinc-200 dark:border-zinc-800 ${portrait ? 'h-32' : 'w-48'}`}
            />
          </a>
          <figcaption>
            <span className="block font-medium text-zinc-900 dark:text-zinc-100">Thumbnail</span>
            Made from this revision with the script&apos;s thumbnail text. Used on YouTube unless
            you pick another image when publishing.
          </figcaption>
        </figure>
      ) : null}
    </>
  );
}
