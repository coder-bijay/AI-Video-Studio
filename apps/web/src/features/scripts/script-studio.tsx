'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@uvs/api-client';
import type { Language } from '@uvs/shared-types';
import { useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState, Spinner } from '@/components/ui/states';
import { useLiveJob } from '@/lib/jobs';
import { formatDate, LANGUAGE_LABELS } from '@/lib/labels';
import { type Claim, useClaims, useGate } from '@/features/verification/api';
import { GateBanner } from '@/features/verification/verification-studio';
import {
  type Scene,
  type ScriptContent,
  scriptKeys,
  type ScriptIssue,
  type VersionView,
  useGenerateScripts,
  useSaveVersion,
  useScripts,
  useVersion,
  useVersions,
} from './api';

const TRANSITIONS = ['CUT', 'FADE', 'SLIDE', 'ZOOM', 'NONE'] as const;
const ORIGIN: Record<VersionView['origin'], string> = {
  GENERATED: 'Generated',
  TRANSLATED: 'Translated',
  EDITED: 'Edited',
};
const input =
  'w-full rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';
const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
const total = (c: ScriptContent) => Math.round(c.scenes.reduce((n, s) => n + s.durationSec, 0));

export function ScriptStudio({ itemId, languages }: { itemId: string; languages: Language[] }) {
  const qc = useQueryClient();
  const gate = useGate(itemId);
  const scripts = useScripts(itemId);
  const generate = useGenerateScripts(itemId);
  const [chosen, setChosen] = useState<Language[]>(languages.slice(0, 1));
  const [instructions, setInstructions] = useState('');
  const [lang, setLang] = useState<Language | null>(null);
  const job = useLiveJob(scripts.data?.job ?? null, () => {
    void qc.invalidateQueries({ queryKey: scriptKeys.list(itemId) });
    void qc.invalidateQueries({ queryKey: ['scripts'] });
  });
  const claims = useClaims(gate.data?.reportId ?? '');

  if (scripts.isPending || gate.isPending) return <LoadingState label="Loading scripts" />;
  if (scripts.isError)
    return <ErrorState message="Could not load scripts." onRetry={() => void scripts.refetch()} />;
  const list = scripts.data.scripts;
  const current = list.find((s) => s.language === lang) ?? list[0] ?? null;
  const running = job?.status === 'QUEUED' || job?.status === 'RUNNING';
  const claimMap = new Map((gate.data?.reportId ? claims.data?.claims : [])?.map((c) => [c.id, c]));

  return (
    <div className="space-y-6">
      {gate.data ? <GateBanner gate={gate.data} /> : null}
      <form
        className="flex flex-wrap items-end gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800"
        onSubmit={(e) => {
          e.preventDefault();
          generate.mutate({ languages: chosen, instructions });
        }}
      >
        <fieldset className="flex flex-col gap-1 text-sm">
          <legend className="mb-1 text-xs text-zinc-500">
            Languages (first is written, others translated)
          </legend>
          {languages.map((l) => (
            <label key={l} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={chosen.includes(l)}
                onChange={(e) => {
                  setChosen((c) => (e.target.checked ? [...c, l] : c.filter((x) => x !== l)));
                }}
              />
              {LANGUAGE_LABELS[l]}
            </label>
          ))}
        </fieldset>
        <label className="flex min-w-60 grow flex-col text-xs text-zinc-500">
          Extra instructions (optional)
          <textarea
            value={instructions}
            onChange={(e) => {
              setInstructions(e.target.value);
            }}
            maxLength={2000}
            rows={2}
            className={`mt-1 ${input}`}
          />
        </label>
        <Button
          type="submit"
          disabled={!gate.data?.allowed || running || generate.isPending || !chosen.length}
        >
          {list.length ? 'Generate new versions' : 'Generate script'}
        </Button>
        {generate.isError ? (
          <p role="alert" className="w-full text-sm text-red-700 dark:text-red-300">
            {errText(generate.error, 'Could not start generation.')}
          </p>
        ) : null}
      </form>
      {running ? (
        <div aria-live="polite">
          <Spinner label={`Writing the script (${String(job.progress)}%)`} />
        </div>
      ) : null}
      {job?.status === 'FAILED' ? (
        <ErrorState title="Script generation failed" message={job.error ?? 'Try again.'} />
      ) : null}

      {current ? (
        <>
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
                {LANGUAGE_LABELS[s.language]} · v{s.latestVersion}
              </button>
            ))}
          </div>
          <ScriptVersions
            key={current.id}
            scriptId={current.id}
            itemId={itemId}
            claims={claimMap}
          />
        </>
      ) : running ? null : (
        <EmptyState
          title="No script yet"
          description="Generate a script once verification passes. Factual scenes are written only from verified claims."
        />
      )}
    </div>
  );
}

function ScriptVersions({
  scriptId,
  itemId,
  claims,
}: {
  scriptId: string;
  itemId: string;
  claims: Map<string, Claim>;
}) {
  const versions = useVersions(scriptId);
  const [selected, setSelected] = useState<string | null>(null);
  const [compareWith, setCompareWith] = useState<string | null>(null);
  const list = versions.data ?? [];
  const currentId = selected ?? list[0]?.id ?? null;
  const version = useVersion(currentId);
  const other = useVersion(compareWith);

  if (versions.isPending) return <LoadingState />;
  if (!list.length || !currentId) return null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col text-xs text-zinc-500">
          Version
          <select
            value={currentId}
            onChange={(e) => {
              setSelected(e.target.value);
            }}
            className={`mt-1 ${input}`}
          >
            {list.map((v) => (
              <option key={v.id} value={v.id}>
                v{v.version} · {ORIGIN[v.origin]} · {formatDate(v.createdAt)}
                {v.traceable ? '' : ' · has issues'}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col text-xs text-zinc-500">
          Compare with
          <select
            value={compareWith ?? ''}
            onChange={(e) => {
              setCompareWith(e.target.value || null);
            }}
            className={`mt-1 ${input}`}
          >
            <option value="">— none —</option>
            {list
              .filter((v) => v.id !== currentId)
              .map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.version} · {ORIGIN[v.origin]}
                </option>
              ))}
          </select>
        </label>
      </div>
      {version.data ? (
        compareWith && other.data ? (
          <Compare a={other.data} b={version.data} />
        ) : (
          <Editor
            key={version.data.id}
            version={version.data}
            itemId={itemId}
            scriptId={scriptId}
            claims={claims}
            onSaved={(id) => {
              setSelected(id);
            }}
          />
        )
      ) : (
        <LoadingState />
      )}
    </div>
  );
}

// Same lists as the script schema (kept here so the browser does not load the AI package).
const SFX: NonNullable<Scene['sfx']>[] = ['WHOOSH', 'POP', 'CHIME', 'DING', 'SPARKLE', 'DRUM'];
const SHADES: NonNullable<Scene['shade']>[] = [
  'NONE',
  'WARM',
  'COOL',
  'VINTAGE',
  'VIGNETTE',
  'BRIGHT',
  'DUSK',
];
const MOODS: ScriptContent['music']['mood'][] = [
  'NONE',
  'CALM',
  'UPBEAT',
  'PLAYFUL',
  'EPIC',
  'CORPORATE',
];
const small = 'rounded border border-zinc-300 px-1 py-0.5 dark:border-zinc-700 dark:bg-zinc-900';

function Suggestions({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="space-y-1 rounded-md bg-indigo-50 p-3 text-sm text-indigo-950 dark:bg-indigo-950 dark:text-indigo-100">
      <p className="font-medium">Suggestions</p>
      <ul className="list-disc pl-5">
        {items.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
    </div>
  );
}

function Issues({ issues, notes }: { issues: ScriptIssue[]; notes: string[] }) {
  if (!issues.length && !notes.length) return null;
  return (
    <div
      role="status"
      className="space-y-1 rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"
    >
      {issues.length ? <p className="font-medium">Checks found {issues.length} issue(s)</p> : null}
      <ul className="list-disc pl-5">
        {issues.map((i, n) => (
          <li key={n}>
            {i.severity === 'error' ? 'Blocking: ' : 'Note: '}
            {i.message}
          </li>
        ))}
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

function Editor({
  version,
  itemId,
  scriptId,
  claims,
  onSaved,
}: {
  version: VersionView;
  itemId: string;
  scriptId: string;
  claims: Map<string, Claim>;
  onSaved: (id: string) => void;
}) {
  const [draft, setDraft] = useState<ScriptContent>(version.content);
  const save = useSaveVersion(itemId, scriptId);
  useEffect(() => {
    setDraft(version.content);
  }, [version.content]);
  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(version.content),
    [draft, version.content],
  );
  const setScene = (i: number, patch: Partial<Scene>) => {
    setDraft((d) => ({ ...d, scenes: d.scenes.map((s, n) => (n === i ? { ...s, ...patch } : s)) }));
  };
  const meta = draft.metadata;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={version.traceable ? 'green' : 'red'}>
          {version.traceable ? 'Traceable' : 'Not production-ready'}
        </Badge>
        {version.needsReview ? <Badge tone="amber">Needs review</Badge> : null}
        <Badge>{ORIGIN[version.origin]}</Badge>
        <span className="text-zinc-500">
          {draft.scenes.length} scenes · {total(draft)} s
          {version.provider ? ` · ${version.provider}/${version.model ?? ''}` : ''}
        </span>
      </div>
      <Issues issues={version.issues} notes={version.notes} />
      <Suggestions items={draft.suggestions} />

      <label className="block text-xs text-zinc-500">
        Title
        <input
          value={draft.title}
          maxLength={150}
          onChange={(e) => {
            setDraft({ ...draft, title: e.target.value });
          }}
          className={`mt-1 ${input}`}
        />
      </label>
      <div className="grid gap-2 md:grid-cols-2">
        <label className="block text-xs text-zinc-500">
          Hook
          <input
            value={draft.hook}
            maxLength={300}
            onChange={(e) => {
              setDraft({ ...draft, hook: e.target.value });
            }}
            className={`mt-1 ${input}`}
          />
        </label>
        <label className="block text-xs text-zinc-500">
          Call to action
          <input
            value={draft.cta}
            maxLength={300}
            onChange={(e) => {
              setDraft({ ...draft, cta: e.target.value });
            }}
            className={`mt-1 ${input}`}
          />
        </label>
      </div>

      <fieldset className="flex flex-wrap items-end gap-4 rounded-lg border border-zinc-200 p-3 text-xs text-zinc-500 dark:border-zinc-800">
        <legend className="px-1 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          Sound and characters
        </legend>
        <label className="flex flex-col gap-1">
          Music
          <select
            value={draft.music.mood}
            onChange={(e) => {
              setDraft({
                ...draft,
                music: { ...draft.music, mood: e.target.value as ScriptContent['music']['mood'] },
              });
            }}
            className={small}
          >
            {MOODS.map((m) => (
              <option key={m} value={m}>
                {m === 'NONE' ? 'No music' : m.toLowerCase()}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Tempo (bpm)
          <input
            type="number"
            min={60}
            max={180}
            value={draft.music.bpm}
            disabled={draft.music.mood === 'NONE'}
            onChange={(e) => {
              const bpm = Math.min(180, Math.max(60, Number(e.target.value) || 100));
              setDraft({ ...draft, music: { ...draft.music, bpm } });
            }}
            className={`w-20 ${small}`}
          />
        </label>
        <p className="text-xs">
          Music and effects are original, made for this video at render time.
        </p>
        {draft.characters.length ? (
          <ul className="w-full space-y-0.5" aria-label="Characters">
            {draft.characters.map((c) => (
              <li key={c.name}>
                <span className="font-medium text-zinc-900 dark:text-zinc-100">{c.name}</span>
                {c.description ? ` — ${c.description}` : ''}
              </li>
            ))}
          </ul>
        ) : null}
      </fieldset>

      <ol className="space-y-3" aria-label="Scenes">
        {draft.scenes.map((s, i) => (
          <li key={i} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold">Scene {i + 1}</span>
              <Badge tone={s.kind === 'POINT' ? 'indigo' : 'neutral'}>{s.kind.toLowerCase()}</Badge>
              {s.factual ? <Badge tone="green">Factual</Badge> : null}
              {s.assetId ? <Badge tone="indigo">Your media</Badge> : null}
              {draft.characters.length || s.speaker ? (
                <label className="flex items-center gap-1">
                  Speaker
                  <select
                    value={s.speaker ?? ''}
                    onChange={(e) => {
                      setScene(i, { speaker: e.target.value || null });
                    }}
                    className={small}
                  >
                    <option value="">Narrator</option>
                    {draft.characters.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                    {s.speaker && !draft.characters.some((c) => c.name === s.speaker) ? (
                      <option value={s.speaker}>{s.speaker}</option>
                    ) : null}
                  </select>
                </label>
              ) : null}
              <label className="flex items-center gap-1">
                Sound
                <select
                  value={s.sfx ?? ''}
                  onChange={(e) => {
                    setScene(i, { sfx: (e.target.value || null) as Scene['sfx'] });
                  }}
                  className={small}
                >
                  <option value="">none</option>
                  {SFX.map((x) => (
                    <option key={x} value={x}>
                      {x.toLowerCase()}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1">
                Shade
                <select
                  value={s.shade ?? 'NONE'}
                  onChange={(e) => {
                    const v = e.target.value as NonNullable<Scene['shade']>;
                    setScene(i, { shade: v === 'NONE' ? null : v });
                  }}
                  className={small}
                >
                  {SHADES.map((x) => (
                    <option key={x} value={x}>
                      {x.toLowerCase()}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ml-auto flex items-center gap-1">
                Seconds
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={s.durationSec}
                  onChange={(e) => {
                    setScene(i, { durationSec: Number(e.target.value) || 1 });
                  }}
                  className="w-16 rounded border border-zinc-300 px-1 py-0.5 dark:border-zinc-700 dark:bg-zinc-900"
                />
              </label>
              <label className="flex items-center gap-1">
                Transition
                <select
                  value={s.transition}
                  onChange={(e) => {
                    setScene(i, { transition: e.target.value as Scene['transition'] });
                  }}
                  className="rounded border border-zinc-300 px-1 py-0.5 dark:border-zinc-700 dark:bg-zinc-900"
                >
                  {TRANSITIONS.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              <label className="text-xs text-zinc-500 md:col-span-2">
                Narration
                <textarea
                  rows={2}
                  value={s.narration}
                  maxLength={1200}
                  onChange={(e) => {
                    setScene(i, { narration: e.target.value });
                  }}
                  className={`mt-1 ${input}`}
                />
              </label>
              <label className="text-xs text-zinc-500">
                On-screen text
                <input
                  value={s.onScreenText}
                  maxLength={200}
                  onChange={(e) => {
                    setScene(i, { onScreenText: e.target.value });
                  }}
                  className={`mt-1 ${input}`}
                />
              </label>
              <label className="text-xs text-zinc-500">
                Motion prompt
                <input
                  value={s.motionPrompt}
                  maxLength={400}
                  onChange={(e) => {
                    setScene(i, { motionPrompt: e.target.value });
                  }}
                  className={`mt-1 ${input}`}
                />
              </label>
              <label className="text-xs text-zinc-500 md:col-span-2">
                Visual prompt
                <textarea
                  rows={2}
                  value={s.visualPrompt}
                  maxLength={800}
                  onChange={(e) => {
                    setScene(i, { visualPrompt: e.target.value });
                  }}
                  className={`mt-1 ${input}`}
                />
              </label>
            </div>
            {s.claimIds.length ? (
              <ul
                className="mt-2 space-y-1 text-xs"
                aria-label={`Claims for scene ${String(i + 1)}`}
              >
                {s.claimIds.map((id) => {
                  const c = claims.get(id);
                  const src = c?.evidence.find((e) => e.stance === 'SUPPORTS')?.source;
                  return (
                    <li key={id} className="rounded bg-zinc-100 px-2 py-1 dark:bg-zinc-800">
                      <span className="font-medium">Claim:</span> {c?.text ?? id}
                      {src ? (
                        <>
                          {' — '}
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="text-indigo-700 hover:underline dark:text-indigo-300"
                          >
                            {src.publisher ?? src.site}
                          </a>
                        </>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>

      <fieldset className="grid gap-2 rounded-lg border border-zinc-200 p-3 md:grid-cols-2 dark:border-zinc-800">
        <legend className="px-1 text-sm font-semibold">Platform metadata</legend>
        <label className="text-xs text-zinc-500">
          Video title
          <input
            value={meta.title}
            maxLength={100}
            onChange={(e) => {
              setDraft({ ...draft, metadata: { ...meta, title: e.target.value } });
            }}
            className={`mt-1 ${input}`}
          />
        </label>
        <label className="text-xs text-zinc-500">
          Thumbnail text
          <input
            value={meta.thumbnailText}
            maxLength={60}
            onChange={(e) => {
              setDraft({ ...draft, metadata: { ...meta, thumbnailText: e.target.value } });
            }}
            className={`mt-1 ${input}`}
          />
        </label>
        <label className="text-xs text-zinc-500 md:col-span-2">
          Description
          <textarea
            rows={3}
            value={meta.description}
            maxLength={5000}
            onChange={(e) => {
              setDraft({ ...draft, metadata: { ...meta, description: e.target.value } });
            }}
            className={`mt-1 ${input}`}
          />
        </label>
        <label className="text-xs text-zinc-500 md:col-span-2">
          Caption
          <textarea
            rows={2}
            value={meta.caption}
            maxLength={2200}
            onChange={(e) => {
              setDraft({ ...draft, metadata: { ...meta, caption: e.target.value } });
            }}
            className={`mt-1 ${input}`}
          />
        </label>
        <label className="text-xs text-zinc-500 md:col-span-2">
          Hashtags (space-separated)
          <input
            value={meta.hashtags.join(' ')}
            onChange={(e) => {
              setDraft({
                ...draft,
                metadata: { ...meta, hashtags: e.target.value.split(/\s+/).filter(Boolean) },
              });
            }}
            className={`mt-1 ${input}`}
          />
        </label>
      </fieldset>

      <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-zinc-200 bg-zinc-50/95 py-3 dark:border-zinc-800 dark:bg-zinc-950/95">
        <Button
          disabled={!dirty || save.isPending}
          onClick={() => {
            save.mutate(
              { fromId: version.id, content: draft },
              {
                onSuccess: (v) => {
                  onSaved(v.id);
                },
              },
            );
          }}
        >
          Save as new version
        </Button>
        <Button
          variant="secondary"
          disabled={!dirty}
          onClick={() => {
            setDraft(version.content);
          }}
        >
          Discard changes
        </Button>
        <span className="text-xs text-zinc-500">
          Saving never changes v{version.version}; it adds a new version and re-checks it.
        </span>
        {save.isError ? (
          <p role="alert" className="w-full text-sm text-red-700 dark:text-red-300">
            {errText(save.error, 'Could not save.')}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Compare({ a, b }: { a: VersionView; b: VersionView }) {
  const n = Math.max(a.content.scenes.length, b.content.scenes.length);
  const fields: (keyof Scene)[] = [
    'narration',
    'onScreenText',
    'visualPrompt',
    'durationSec',
    'claimIds',
  ];
  return (
    <div className="space-y-3">
      <p className="text-sm text-zinc-500">
        v{a.version} (left) compared with v{b.version} (right). Changed fields are highlighted.
      </p>
      {Array.from({ length: n }, (_, i) => {
        const x = a.content.scenes[i];
        const y = b.content.scenes[i];
        return (
          <div key={i} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
            <p className="mb-2 text-xs font-semibold">Scene {i + 1}</p>
            {fields.map((f) => {
              const l = x ? String(x[f]) : '—';
              const r = y ? String(y[f]) : '—';
              const changed = l !== r;
              return (
                <div key={f} className="grid gap-2 text-sm md:grid-cols-[8rem_1fr_1fr]">
                  <span className="text-xs text-zinc-500">{f}</span>
                  <span className={changed ? 'rounded bg-red-50 px-1 dark:bg-red-950' : ''}>
                    {l}
                  </span>
                  <span className={changed ? 'rounded bg-emerald-50 px-1 dark:bg-emerald-950' : ''}>
                    {r}
                    {changed ? <span className="sr-only"> (changed)</span> : null}
                  </span>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
