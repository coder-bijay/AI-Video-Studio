'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@uvs/api-client';
import type { Language } from '@uvs/shared-types';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState, Spinner } from '@/components/ui/states';
import { API_BASE_URL } from '@/lib/api';
import { useLiveJob } from '@/lib/jobs';
import { LANGUAGE_LABELS } from '@/lib/labels';
import { useScripts, useVersions } from '@/features/scripts/api';
import {
  assetKeys,
  type GenerateMediaInput,
  type MediaRole,
  type MediaScene,
  useGenerateMedia,
  useMediaPlan,
  useSelectMedia,
  useAddKidsVoice,
  useKidsVoices,
  useVoices,
} from './api';
import { AssetPicker, AssetPreview, Provenance } from './library';

const input =
  'w-full rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';
const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export function MediaStudio({ itemId, projectId }: { itemId: string; projectId: string }) {
  const scripts = useScripts(itemId);
  const [lang, setLang] = useState<Language | null>(null);
  if (scripts.isPending) return <LoadingState label="Loading scripts" />;
  if (scripts.isError) return <ErrorState message="Could not load scripts." />;
  const list = scripts.data.scripts;
  const current = list.find((s) => s.language === lang) ?? list[0];
  if (!current)
    return (
      <EmptyState
        title="Write a script first"
        description="Narration, visuals and subtitles are made from a script version."
        action={
          <Link
            href={`/content/${itemId}/script`}
            className="text-sm text-indigo-700 hover:underline dark:text-indigo-300"
          >
            Open Script Studio
          </Link>
        }
      />
    );
  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Language" className="flex gap-2">
        {list.map((s) => (
          <button
            key={s.id}
            role="tab"
            type="button"
            aria-selected={current.id === s.id}
            onClick={() => {
              setLang(s.language);
            }}
            className={`rounded-md px-3 py-1.5 text-sm ${
              current.id === s.id
                ? 'bg-indigo-600 text-white'
                : 'border border-zinc-300 dark:border-zinc-700'
            }`}
          >
            {LANGUAGE_LABELS[s.language]}
          </button>
        ))}
      </div>
      <VersionMedia key={current.id} scriptId={current.id} projectId={projectId} />
    </div>
  );
}

function VersionMedia({ scriptId, projectId }: { scriptId: string; projectId: string }) {
  const versions = useVersions(scriptId);
  const [versionId, setVersionId] = useState<string | null>(null);
  const list = versions.data ?? [];
  const id = versionId ?? list[0]?.id ?? null;
  const summary = list.find((v) => v.id === id);
  if (versions.isPending) return <LoadingState />;
  if (!id || !summary) return null;
  return (
    <div className="space-y-5">
      <label className="flex max-w-sm flex-col text-xs text-zinc-500">
        Script version
        <select
          value={id}
          onChange={(e) => {
            setVersionId(e.target.value);
          }}
          className={`mt-1 ${input}`}
        >
          {list.map((v) => (
            <option key={v.id} value={v.id}>
              v{v.version}
              {v.traceable ? '' : ' · has blocking issues'}
            </option>
          ))}
        </select>
      </label>
      {summary.traceable ? null : (
        <p
          role="alert"
          className="rounded-md bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200"
        >
          This version has blocking issues. Fix them in Script Studio and save a new version before
          producing media.
        </p>
      )}
      <Plan key={id} versionId={id} projectId={projectId} traceable={summary.traceable} />
    </div>
  );
}

/** Kids' voices from the provider's library: listen to a sample, then add one and use it. */
function KidsVoiceLibrary({
  language,
  onPick,
}: {
  language: string;
  onPick: (voiceId: string) => void;
}) {
  const kids = useKidsVoices(language, true);
  const add = useAddKidsVoice();
  if (kids.isPending) return <LoadingState label="Looking for kids voices" />;
  if (kids.isError)
    return (
      <ErrorState
        message={
          kids.error instanceof ApiError ? kids.error.message : 'Could not load kids voices.'
        }
        onRetry={() => void kids.refetch()}
      />
    );
  const { voices, language: found } = kids.data;
  return (
    <div className="space-y-2 rounded-md border border-zinc-200 p-3 text-sm dark:border-zinc-800">
      <p className="text-xs text-zinc-500">
        Free voices made for children&apos;s videos
        {found !== language
          ? ` (English ones: none were found in this language, and they can speak it)`
          : ''}
        . Using one adds it to your voice provider account.
      </p>
      {voices.length === 0 ? (
        <p className="text-xs text-zinc-500">No more kids voices were found.</p>
      ) : (
        <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {voices.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="min-w-40 flex-1">
                <span className="font-medium">{v.name}</span>
                {v.description ? (
                  <span className="block text-xs text-zinc-500">{v.description}</span>
                ) : null}
              </span>
              {v.previewUrl ? (
                <audio controls preload="none" src={v.previewUrl} className="h-8 max-w-56">
                  <track kind="captions" />
                </audio>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                disabled={add.isPending}
                onClick={() => {
                  add.mutate(
                    { language: found, voiceId: v.id, ownerPublicId: v.ownerPublicId },
                    {
                      onSuccess: (r) => {
                        onPick(r.voiceId);
                      },
                    },
                  );
                }}
              >
                Use this voice
              </Button>
            </li>
          ))}
        </ul>
      )}
      {add.isError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {add.error instanceof ApiError ? add.error.message : 'The voice could not be added.'}
        </p>
      ) : null}
    </div>
  );
}

function GenerateForm({
  versionId,
  language,
  disabled,
}: {
  versionId: string;
  language: string;
  disabled: boolean;
}) {
  const voices = useVoices();
  const [showKids, setShowKids] = useState(false);
  const kidsVoices = (voices.data?.voices ?? []).filter((v) => v.kids);
  const otherVoices = (voices.data?.voices ?? []).filter((v) => !v.kids);
  const generate = useGenerateMedia(versionId);
  const [voiceId, setVoiceId] = useState('');
  const [speed, setSpeed] = useState(1);
  const [prons, setProns] = useState<{ term: string; say: string }[]>([]);
  const [include, setInclude] = useState<GenerateMediaInput['include']>({
    voice: true,
    images: true,
    subtitles: true,
  });
  const [regenerate, setRegenerate] = useState(false);
  useEffect(() => {
    if (!voiceId && voices.data?.voices[0]) setVoiceId(voices.data.voices[0].id);
  }, [voiceId, voices.data]);

  return (
    <form
      className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800"
      onSubmit={(e) => {
        e.preventDefault();
        generate.mutate({
          voiceId,
          speed,
          pronunciations: prons.filter((p) => p.term.trim() && p.say.trim()),
          include,
          regenerate,
        });
      }}
    >
      {showKids ? (
        <KidsVoiceLibrary
          language={language}
          onPick={(id) => {
            setVoiceId(id);
            setShowKids(false);
          }}
        />
      ) : null}
      <div className="grid gap-3 md:grid-cols-3">
        <label className="text-xs text-zinc-500">
          Voice
          <select
            value={voiceId}
            onChange={(e) => {
              setVoiceId(e.target.value);
            }}
            className={`mt-1 ${input}`}
            disabled={!voices.data}
          >
            {kidsVoices.length ? (
              <optgroup label="Kids voices">
                {kidsVoices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                    {v.description ? ` — ${v.description}` : ''}
                  </option>
                ))}
              </optgroup>
            ) : null}
            <optgroup label={kidsVoices.length ? 'Other voices' : 'Voices'}>
              {otherVoices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                  {v.description ? ` — ${v.description}` : ''}
                </option>
              ))}
            </optgroup>
          </select>
          {voices.data?.provider === 'mock' ? (
            <span className="mt-1 block">
              No voice provider is configured: placeholder audio is used.
            </span>
          ) : null}
          {voices.data?.stale ? (
            <span className="mt-1 block">
              The voice provider is not answering right now; these are the voices from a moment ago.
            </span>
          ) : null}
          {voices.isError ? (
            <span role="alert" className="mt-1 block text-red-700 dark:text-red-300">
              {voices.error instanceof ApiError
                ? voices.error.message
                : 'Could not load the voices.'}{' '}
              <button type="button" className="underline" onClick={() => void voices.refetch()}>
                Try again
              </button>
            </span>
          ) : null}
          {voices.data?.kidsLibrary ? (
            <button
              type="button"
              className="mt-1 block underline"
              onClick={() => {
                setShowKids(!showKids);
              }}
            >
              {showKids ? 'Hide kids voices' : 'More kids voices…'}
            </button>
          ) : null}
        </label>
        <label className="text-xs text-zinc-500">
          Pace ({speed.toFixed(2)}×)
          <input
            type="range"
            min={0.7}
            max={1.2}
            step={0.05}
            value={speed}
            onChange={(e) => {
              setSpeed(Number(e.target.value));
            }}
            className="mt-2 w-full"
          />
        </label>
        <fieldset className="text-sm">
          <legend className="text-xs text-zinc-500">Generate</legend>
          {(['voice', 'images', 'subtitles'] as const).map((k) => (
            <label key={k} className="mr-3 inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={include[k]}
                onChange={(e) => {
                  setInclude({ ...include, [k]: e.target.checked });
                }}
              />
              {k === 'voice' ? 'Narration' : k === 'images' ? 'Visuals' : 'Subtitles'}
            </label>
          ))}
        </fieldset>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-xs text-zinc-500">
          Pronunciation (how the voice should say a word; subtitles keep the spelling)
        </legend>
        {prons.map((p, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <input
              aria-label={`Word ${String(i + 1)}`}
              placeholder="Word"
              value={p.term}
              maxLength={80}
              onChange={(e) => {
                setProns(prons.map((x, n) => (n === i ? { ...x, term: e.target.value } : x)));
              }}
              className={`max-w-48 ${input}`}
            />
            <span aria-hidden>→</span>
            <input
              aria-label={`Say word ${String(i + 1)} as`}
              placeholder="Say it as"
              value={p.say}
              maxLength={120}
              onChange={(e) => {
                setProns(prons.map((x, n) => (n === i ? { ...x, say: e.target.value } : x)));
              }}
              className={`max-w-56 ${input}`}
            />
            <Button
              variant="ghost"
              onClick={() => {
                setProns(prons.filter((_, n) => n !== i));
              }}
              aria-label={`Remove pronunciation ${String(i + 1)}`}
            >
              Remove
            </Button>
          </div>
        ))}
        <Button
          variant="secondary"
          disabled={prons.length >= 50}
          onClick={() => {
            setProns([...prons, { term: '', say: '' }]);
          }}
        >
          Add pronunciation
        </Button>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          disabled={
            disabled ||
            generate.isPending ||
            !voiceId ||
            !(include.voice || include.images || include.subtitles)
          }
        >
          Generate media
        </Button>
        <label className="inline-flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={regenerate}
            onChange={(e) => {
              setRegenerate(e.target.checked);
            }}
          />
          Make new files even if matching ones exist
        </label>
      </div>
      {generate.isError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {errText(generate.error, 'Could not start media generation.')}
        </p>
      ) : null}
    </form>
  );
}

function Plan({
  versionId,
  projectId,
  traceable,
}: {
  versionId: string;
  projectId: string;
  traceable: boolean;
}) {
  const qc = useQueryClient();
  const plan = useMediaPlan(versionId);
  const job = useLiveJob(plan.data?.job ?? null, () => {
    void qc.invalidateQueries({ queryKey: assetKeys.plan(versionId) });
    void qc.invalidateQueries({ queryKey: assetKeys.all });
  });
  if (plan.isPending) return <LoadingState label="Loading media" />;
  if (plan.isError)
    return <ErrorState message="Could not load media." onRetry={() => void plan.refetch()} />;
  const running = job?.status === 'QUEUED' || job?.status === 'RUNNING';
  return (
    <div className="space-y-5">
      <GenerateForm
        versionId={versionId}
        language={plan.data.language}
        disabled={!traceable || running}
      />
      {running ? (
        <div aria-live="polite">
          <Spinner label={`Generating media (${String(job.progress)}%)`} />
        </div>
      ) : null}
      {job?.status === 'FAILED' ? (
        <ErrorState title="Media generation failed" message={job.error ?? 'Try again.'} />
      ) : null}
      <ol className="space-y-3" aria-label="Scenes">
        {plan.data.scenes.map((s) => (
          <SceneMedia key={s.index} scene={s} versionId={versionId} projectId={projectId} />
        ))}
      </ol>
      <section
        className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"
        aria-labelledby="subs-h"
      >
        <h2 id="subs-h" className="mb-2 text-sm font-semibold">
          Subtitles
        </h2>
        {plan.data.subtitles ? (
          <div className="space-y-2">
            <AssetPreview asset={plan.data.subtitles} />
            <Provenance asset={plan.data.subtitles} />
          </div>
        ) : (
          <p className="text-sm text-zinc-500">Not generated yet.</p>
        )}
        <a
          href={`${API_BASE_URL}/script-versions/${versionId}/subtitles.srt`}
          download
          className="mt-2 inline-block text-xs text-indigo-700 hover:underline dark:text-indigo-300"
        >
          Download SRT (planned timing; a rendered video has exact timing)
        </a>
      </section>
    </div>
  );
}

function SceneMedia({
  scene,
  versionId,
  projectId,
}: {
  scene: MediaScene;
  versionId: string;
  projectId: string;
}) {
  const [picking, setPicking] = useState<MediaRole | null>(null);
  const select = useSelectMedia(versionId);
  return (
    <li className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold">Scene {scene.index + 1}</span>
        <Badge>{scene.kind.toLowerCase()}</Badge>
        <span className="text-zinc-500">{scene.durationSec} s</span>
      </div>
      <div className="grid gap-3 md:grid-cols-[10rem_1fr]">
        <div className="space-y-2">
          {scene.visual ? (
            <AssetPreview asset={scene.visual} />
          ) : (
            <div className="flex aspect-[9/16] items-center justify-center rounded bg-zinc-100 p-2 text-center text-xs text-zinc-500 dark:bg-zinc-800">
              No visual yet
            </div>
          )}
          <Button
            variant="secondary"
            className="w-full"
            onClick={() => {
              setPicking(picking === 'VISUAL' ? null : 'VISUAL');
            }}
          >
            Replace visual
          </Button>
        </div>
        <div className="space-y-2 text-sm">
          <p>{scene.narration}</p>
          <p className="text-xs text-zinc-500">Visual prompt: {scene.visualPrompt}</p>
          {scene.voice ? (
            <AssetPreview asset={scene.voice} />
          ) : (
            <p className="text-xs text-zinc-500">No narration yet.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                setPicking(picking === 'VOICE' ? null : 'VOICE');
              }}
            >
              Use other narration
            </Button>
          </div>
          {scene.visual || scene.voice ? (
            <details className="text-xs">
              <summary className="cursor-pointer text-zinc-500">Where these came from</summary>
              <div className="mt-2 space-y-3">
                {scene.visual ? <Provenance asset={scene.visual} /> : null}
                {scene.voice ? <Provenance asset={scene.voice} /> : null}
              </div>
            </details>
          ) : null}
        </div>
      </div>
      {picking ? (
        <div className="mt-3">
          <AssetPicker
            kinds={picking === 'VISUAL' ? ['IMAGE', 'VIDEO'] : ['AUDIO']}
            projectId={projectId}
            onCancel={() => {
              setPicking(null);
            }}
            onPick={(a) => {
              select.mutate(
                { scene: scene.index, role: picking, assetId: a.id },
                {
                  onSuccess: () => {
                    setPicking(null);
                  },
                },
              );
            }}
          />
          {select.isError ? (
            <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
              {errText(select.error, 'Could not use this file.')}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
