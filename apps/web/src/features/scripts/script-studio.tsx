'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@uvs/api-client';
import type { Language } from '@uvs/shared-types';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState, Spinner } from '@/components/ui/states';
import { API_BASE_URL } from '@/lib/api';
import { useLiveJob } from '@/lib/jobs';
import { formatDate, LANGUAGE_LABELS } from '@/lib/labels';
import { type Claim, useClaims, useGate } from '@/features/verification/api';
import { GateBanner } from '@/features/verification/verification-studio';
import { useAsset } from '@/features/media/api';
import { AssetPicker } from '@/features/media/library';
import {
  type Scene,
  type ScriptContent,
  scriptKeys,
  type ScriptIssue,
  type VersionView,
  useCancelScriptJob,
  useGenerateScripts,
  useSaveVersion,
  useScripts,
  useVersion,
  useVersions,
} from './api';
import { TellTheEditor } from './copilot-box';
import { cleanGoals, goalsFromText, MAX_GOALS } from './goals';
import { swapHook } from './hooks';
import { applyQuickEdit, QUICK_EDITS, type QuickEdit } from './quick-edits';
import {
  addSceneAfter,
  deleteScene,
  duplicateScene,
  MAX_SCENES,
  moveScene,
  record,
  redo,
  startHistory,
  undo,
} from './timeline';

const TRANSITIONS = ['CUT', 'FADE', 'SLIDE', 'ZOOM', 'NONE'] as const;
const ORIGIN: Record<VersionView['origin'], string> = {
  GENERATED: 'Generated',
  TRANSLATED: 'Translated',
  EDITED: 'Edited',
};
const input =
  'w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';
const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
/** From this length on, scenes can open chapters (same as the script writer). */
const LONG_VIDEO_SEC = 120;
const total = (c: ScriptContent) => Math.round(c.scenes.reduce((n, s) => n + s.durationSec, 0));

export function ScriptStudio({ itemId, languages }: { itemId: string; languages: Language[] }) {
  const qc = useQueryClient();
  const gate = useGate(itemId);
  const scripts = useScripts(itemId);
  const generate = useGenerateScripts(itemId);
  const cancel = useCancelScriptJob(itemId);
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
        className="flex flex-wrap items-end gap-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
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
        <div aria-live="polite" className="space-y-1">
          <div className="flex flex-wrap items-center gap-3">
            <Spinner label={`Writing the script (${String(job.progress)}%)`} />
            <Button
              variant="secondary"
              disabled={cancel.isPending}
              onClick={() => {
                cancel.mutate(job.id);
              }}
            >
              Stop
            </Button>
          </div>
          <p className="text-xs text-zinc-500">
            Usually under a minute. When an AI is busy the studio moves on to the next one, and the
            bar moves with it. If it stops moving for a few minutes, press Stop and generate again.
          </p>
          {cancel.isError ? (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {errText(cancel.error, 'Could not stop it.')}
            </p>
          ) : null}
          {job.error ? (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              Waiting on the AI provider: {job.error}
            </p>
          ) : null}
        </div>
      ) : null}
      {job?.status === 'FAILED' ? (
        <ErrorState title="Script generation failed" message={job.error ?? 'Try again.'} />
      ) : null}

      {current && !running ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
          <span>
            The script is ready. Edit it below if you like, then make the voice and pictures.
          </span>
          <Link
            href={`/content/${itemId}/media`}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-500"
          >
            Next: Media →
          </Link>
        </div>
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
          icon="quote"
          title="No script yet"
          description={
            gate.data?.path === 'FACTUAL'
              ? 'Generate a script once verification passes. Factual scenes are written only from verified claims.'
              : 'Pick the languages and press Generate script.'
          }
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
const SFX: NonNullable<Scene['sfx']>[] = [
  'WHOOSH',
  'POP',
  'CHIME',
  'DING',
  'SPARKLE',
  'DRUM',
  'MEOW',
  'CLAP',
];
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
  'NURSERY',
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
  // Undo/redo history around the draft (P24-04). Typing in one field is a single step.
  const [hist, setHist] = useState(() => startHistory(version.content));
  const draft = hist.present;
  const save = useSaveVersion(itemId, scriptId);
  const [picking, setPicking] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => {
    setHist(startHistory(version.content));
  }, [version.content]);
  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(version.content),
    [draft, version.content],
  );
  // Unsaved script edits were lost without warning on refresh or when the tab was closed.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
    };
  }, [dirty]);
  /** A change to the draft. Edits to one top-level field merge into one undo step. */
  const setDraft = (next: ScriptContent, key?: string) => {
    setHist((h) => {
      const changed = (Object.keys(next) as (keyof ScriptContent)[]).filter(
        (k) => next[k] !== h.present[k],
      );
      const auto = changed.length === 1 && changed[0] !== 'scenes' ? String(changed[0]) : null;
      return record(h, next, key ?? auto);
    });
  };
  const setScene = (i: number, patch: Partial<Scene>) => {
    setHist((h) =>
      record(
        h,
        {
          ...h.present,
          scenes: h.present.scenes.map((s, n) => (n === i ? { ...s, ...patch } : s)),
        },
        `scene:${String(i)}:${Object.keys(patch).join(',')}`,
      ),
    );
  };
  /** Structural changes (move, copy, delete, add) are always their own undo step. */
  const change = (fn: (c: ScriptContent) => ScriptContent, focus?: number) => {
    setHist((h) => record(h, fn(h.present)));
    if (focus !== undefined) setSelected(focus);
  };
  const doUndo = useCallback(() => {
    setHist(undo);
  }, []);
  const doRedo = useCallback(() => {
    setHist(redo);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      // Text fields keep their own undo; the shortcut works everywhere else on the page.
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        doUndo();
      } else if ((k === 'z' && e.shiftKey) || k === 'y') {
        e.preventDefault();
        doRedo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [doUndo, doRedo]);
  const focusScene = (i: number) => {
    setSelected(i);
    document
      .getElementById(`scene-${String(i)}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
      {draft.hookVariants.length ? (
        <div className="space-y-2 rounded-md border border-zinc-200 p-3 text-sm dark:border-zinc-800">
          <p className="font-medium">Hook options</p>
          <p className="text-xs text-zinc-500">
            Now: “{draft.hook}”. Try another opening line; save to keep it, and render each version
            to compare.
          </p>
          <ul className="space-y-1.5">
            {draft.hookVariants.map((h, i) => (
              <li key={h} className="flex items-start justify-between gap-3">
                <span>“{h}”</span>
                <Button
                  type="button"
                  variant="secondary"
                  className="shrink-0 px-2.5 py-1 text-xs"
                  onClick={() => {
                    change((c) => swapHook(c, i));
                  }}
                >
                  Use this hook
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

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

      <label className="block text-xs text-zinc-500">
        Learning goals (one per line, up to {MAX_GOALS}; for your package, never spoken)
        <textarea
          rows={3}
          value={draft.learningGoals.join('\n')}
          onChange={(e) => {
            setDraft({ ...draft, learningGoals: goalsFromText(e.target.value) });
          }}
          className={`mt-1 ${input}`}
        />
      </label>

      <fieldset className="flex flex-wrap items-end gap-4 rounded-xl border border-zinc-200 p-3 text-xs text-zinc-500 dark:border-zinc-800">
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

      <Timeline
        scenes={draft.scenes}
        selected={selected}
        onSelect={focusScene}
        canUndo={hist.past.length > 0}
        canRedo={hist.future.length > 0}
        onUndo={doUndo}
        onRedo={doRedo}
      />

      <div
        className="flex flex-wrap items-center gap-1 text-xs"
        role="toolbar"
        aria-label="Quick edits"
      >
        <span className="mr-1 text-zinc-500">Quick edits:</span>
        {(Object.keys(QUICK_EDITS) as QuickEdit[]).map((k) => (
          <SceneAction
            key={k}
            label={QUICK_EDITS[k].label}
            hint={QUICK_EDITS[k].hint}
            onClick={() => {
              change((c) => applyQuickEdit(c, k));
            }}
          >
            {QUICK_EDITS[k].label}
          </SceneAction>
        ))}
        <span className="ml-1 text-zinc-500">Words never change; undo brings it back.</span>
      </div>

      <TellTheEditor
        content={draft}
        onApply={(next) => {
          change(() => next);
        }}
      />

      <ol className="space-y-3" aria-label="Scenes">
        {draft.scenes.map((s, i) => (
          <li
            key={i}
            id={`scene-${String(i)}`}
            className={`scroll-mt-20 rounded-2xl border bg-white p-4 shadow-[0_1px_2px_rgb(16_13_34/0.04)] transition dark:bg-zinc-900 ${
              selected === i
                ? 'border-indigo-400 ring-4 ring-indigo-500/10 dark:border-indigo-600'
                : 'border-zinc-200 dark:border-zinc-800'
            }`}
          >
            <div
              className="mb-3 flex flex-wrap items-center gap-1 text-xs"
              role="toolbar"
              aria-label={`Scene ${String(i + 1)} actions`}
            >
              <span
                aria-hidden
                className="mr-2 grid size-7 place-items-center rounded-lg bg-ink-900 font-display text-sm font-bold text-white dark:bg-indigo-600"
              >
                {i + 1}
              </span>
              <SceneAction
                label="Move up"
                disabled={i === 0}
                onClick={() => {
                  change((c) => moveScene(c, i, i - 1), i - 1);
                }}
              >
                ↑
              </SceneAction>
              <SceneAction
                label="Move down"
                disabled={i === draft.scenes.length - 1}
                onClick={() => {
                  change((c) => moveScene(c, i, i + 1), i + 1);
                }}
              >
                ↓
              </SceneAction>
              <SceneAction
                label="Duplicate"
                disabled={draft.scenes.length >= MAX_SCENES}
                onClick={() => {
                  change((c) => duplicateScene(c, i), i + 1);
                }}
              >
                Duplicate
              </SceneAction>
              <SceneAction
                label="Add a scene after this one"
                disabled={draft.scenes.length >= MAX_SCENES}
                onClick={() => {
                  change((c) => addSceneAfter(c, i), i + 1);
                }}
              >
                + Scene after
              </SceneAction>
              <SceneAction
                label="Delete"
                disabled={draft.scenes.length <= 1}
                onClick={() => {
                  change((c) => deleteScene(c, i), Math.max(0, i - 1));
                }}
              >
                Delete
              </SceneAction>
              <span className="mx-1 h-4 w-px bg-zinc-200 dark:bg-zinc-800" aria-hidden />
              <SceneMedia
                assetId={s.assetId}
                startSec={s.clipStartSec}
                onStart={(clipStartSec) => {
                  setScene(i, { clipStartSec });
                }}
                onPick={() => {
                  setPicking(i);
                }}
                onClear={() => {
                  setScene(i, { assetId: null, clipStartSec: null });
                }}
              />
            </div>
            {picking === i ? (
              <div className="mb-2">
                <AssetPicker
                  kinds={['IMAGE', 'VIDEO']}
                  onCancel={() => {
                    setPicking(null);
                  }}
                  onPick={(a) => {
                    setScene(i, { assetId: a.id, clipStartSec: null });
                    setPicking(null);
                  }}
                />
              </div>
            ) : null}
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
                  className="rounded-lg border border-zinc-300 px-1 py-0.5 dark:border-zinc-700 dark:bg-zinc-900"
                >
                  {TRANSITIONS.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              {total(draft) >= LONG_VIDEO_SEC || s.chapter !== null ? (
                <label className="text-xs text-zinc-500 md:col-span-2">
                  Chapter starting here (optional; shown in the YouTube description)
                  <input
                    value={s.chapter ?? ''}
                    maxLength={80}
                    onChange={(e) => {
                      setScene(i, { chapter: e.target.value || null });
                    }}
                    className={`mt-1 ${input}`}
                  />
                </label>
              ) : null}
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
                    <li key={id} className="rounded-lg bg-zinc-100 px-2 py-1 dark:bg-zinc-800">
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

      <fieldset className="grid gap-2 rounded-xl border border-zinc-200 p-3 md:grid-cols-2 dark:border-zinc-800">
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

      <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-2 rounded-2xl border border-zinc-200 bg-white/90 px-4 py-3 shadow-[0_12px_32px_-16px_rgb(16_13_34/0.45)] backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/90">
        <Button
          disabled={!dirty || save.isPending}
          onClick={() => {
            save.mutate(
              { fromId: version.id, content: { ...draft, learningGoals: cleanGoals(draft) } },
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
            setHist(startHistory(version.content));
          }}
        >
          Discard changes
        </Button>
        {dirty ? (
          <span className="text-xs text-zinc-500">
            Save first to download the package with your changes.
          </span>
        ) : (
          <a
            href={`${API_BASE_URL}/script-versions/${version.id}/package.md`}
            download
            title="Goals, timed scenes, image prompts, music, title, description and hashtags in one document"
            className="text-sm font-medium text-indigo-700 hover:underline dark:text-indigo-300"
          >
            Download content package
          </a>
        )}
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

const KIND_COLOR: Record<Scene['kind'], string> = {
  HOOK: 'bg-amber-200 dark:bg-amber-900',
  INTRO: 'bg-sky-200 dark:bg-sky-900',
  POINT: 'bg-indigo-200 dark:bg-indigo-900',
  CTA: 'bg-emerald-200 dark:bg-emerald-900',
  ENDING: 'bg-zinc-300 dark:bg-zinc-700',
};

/** The scenes laid out by length (P24-04). Click one to jump to it. */
function Timeline({
  scenes,
  selected,
  onSelect,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: {
  scenes: Scene[];
  selected: number | null;
  onSelect: (i: number) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}) {
  const total = scenes.reduce((n, s) => n + s.durationSec, 0);
  let at = 0;
  return (
    <section aria-label="Timeline" className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-xs text-zinc-500">
        <span className="font-semibold text-zinc-900 dark:text-zinc-100">Timeline</span>
        <span className="flex items-center gap-1">
          <Button variant="secondary" disabled={!canUndo} onClick={onUndo} title="Undo (Ctrl+Z)">
            Undo
          </Button>
          <Button
            variant="secondary"
            disabled={!canRedo}
            onClick={onRedo}
            title="Redo (Ctrl+Shift+Z)"
          >
            Redo
          </Button>
        </span>
      </div>
      <ol className="flex h-12 w-full overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800">
        {scenes.map((s, i) => {
          const start = at;
          at += s.durationSec;
          return (
            <li key={i} style={{ flexGrow: s.durationSec, flexBasis: 0 }} className="min-w-6">
              <button
                type="button"
                onClick={() => {
                  onSelect(i);
                }}
                aria-current={selected === i ? 'true' : undefined}
                title={`Scene ${String(i + 1)} · ${s.kind.toLowerCase()} · ${String(s.durationSec)} s · from ${start.toFixed(1)} s`}
                className={`flex h-full w-full flex-col items-start justify-center overflow-hidden border-r border-white px-1 text-left text-[10px] leading-tight text-zinc-800 last:border-r-0 dark:border-zinc-950 dark:text-zinc-100 ${KIND_COLOR[s.kind]} ${
                  selected === i ? 'ring-2 ring-indigo-500 ring-inset' : ''
                }`}
              >
                <span className="font-semibold">{i + 1}</span>
                <span>{s.durationSec}s</span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="text-xs text-zinc-500">
        {scenes.length} scenes · {Math.round(total)} s planned. Scenes stretch to fit narration, so
        the rendered length can be a little longer.
      </p>
    </section>
  );
}

function SceneAction({
  label,
  hint,
  disabled,
  onClick,
  children,
}: {
  label: string;
  /** Longer explanation shown on hover; defaults to the label. */
  hint?: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={hint ?? label}
      disabled={disabled}
      onClick={onClick}
      className="rounded-lg border border-zinc-300 px-1.5 py-0.5 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
    >
      {children}
    </button>
  );
}

/** The scene's picture: one of your own images or clips, or a generated one. */
function SceneMedia({
  assetId,
  startSec,
  onStart,
  onPick,
  onClear,
}: {
  assetId: string | null;
  startSec: number | null;
  onStart: (sec: number | null) => void;
  onPick: () => void;
  onClear: () => void;
}) {
  const a = useAsset(assetId);
  return (
    <span className="flex items-center gap-1">
      {assetId ? (
        <>
          <span className="max-w-40 truncate text-zinc-600 dark:text-zinc-300">
            {a.data
              ? `${a.data.kind === 'VIDEO' ? 'Clip' : 'Image'}: ${a.data.title}`
              : 'Your media'}
          </span>
          {a.data?.kind === 'VIDEO' ? (
            <label
              className="flex items-center gap-1"
              title="Leave empty and the studio shows the clip's best part: well lit, sharp and steady"
            >
              Start at
              <input
                type="number"
                min={0}
                max={Math.max(0, Math.floor(a.data.durationSec ?? 3600))}
                step={0.5}
                value={startSec ?? ''}
                placeholder="best part"
                onChange={(e) => {
                  const n = Number(e.target.value);
                  onStart(e.target.value === '' || !(n >= 0) ? null : Math.min(n, 3600));
                }}
                className={`w-24 ${small}`}
              />
              s
            </label>
          ) : null}
          <SceneAction label="Use a generated picture instead" onClick={onClear}>
            Use generated
          </SceneAction>
        </>
      ) : null}
      <SceneAction label="Show one of your images or clips" onClick={onPick}>
        {assetId ? 'Change media' : 'Use my media'}
      </SceneAction>
    </span>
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
          <div key={i} className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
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
