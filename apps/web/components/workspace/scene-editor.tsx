'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type DragEvent } from 'react';
import { ASSET_DRAG_TYPE, AssetThumb } from '@/components/media-tray';
import { Badge, Button, Card } from '@/components/ui';
import { api, useJob } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import { uploadAsset, visualFileProblem, VISUAL_MIME, type UploadedAsset } from '@/lib/upload';
import { autoTiming, checkSceneTiming, durationWindow, fitNarration, fitToDuration, MIN_SCENE_SECONDS, speechSeconds } from '@avs/shared-types';
import type { Scene } from './types';

export type SceneEdits = Record<number, Partial<Scene>>;

const TRANSITIONS = [
  { value: '', label: 'Template default' },
  { value: 'fade', label: 'Fade' },
  { value: 'cut', label: 'Cut' },
];

/** Where a scene's picture comes from, and whether anyone else holds rights in it. */
export function rightsOf(asset: UploadedAsset | undefined, assetId: string | null): { label: string; tone: 'green' | 'amber' | 'gray'; title: string } {
  if (!assetId) return { label: 'Made by the app', tone: 'green', title: 'Animated background drawn by the app: no one else’s work.' };
  if (!asset) return { label: 'Your media', tone: 'gray', title: 'From your library.' };
  if (asset.license === 'AI-generated') {
    return asset.type === 'VIDEO'
      ? { label: 'AI clip', tone: 'green', title: 'Animated by AI from this scene’s checked AI picture, then checked again before use. No one else’s work.' }
      : {
          label: 'AI picture',
          tone: 'green',
          title: 'Made for this scene by AI from the topic and its checked facts, then checked before use. No one else’s work.',
        };
  }
  if (asset.provider === 'openverse') {
    const pd = /^(CC0|Public Domain)/i.test(asset.license ?? '');
    return pd
      ? { label: 'Public domain', tone: 'green', title: `${asset.license}: free to use with no credit; no copyright to claim.` }
      : { label: 'Credit needed', tone: 'amber', title: `${asset.license ?? 'Open licence'}: allowed, but the creator must be credited (added to the post).` };
  }
  return { label: 'Your upload', tone: 'gray', title: 'You confirmed you have the rights to this file.' };
}

/** Stock titles sometimes carry HTML or run on: plain, short text only. */
const plainTitle = (t: string) =>
  t
    .replace(/<[^>]*>?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'Public domain photo';

interface Suggestions {
  library: { assetId: string; type: string; tags: string[]; license: string | null; score: number }[];
  stock: { id: string; title: string; thumbnailUrl: string | null; license: string; source: string | null; score: number }[];
  stockNote: string | null;
}

interface AutoPick {
  jobId: string;
  image: { id: string; title: string };
}

/** One scene's media slot: drop a tile or a file, upload, pick from the library, let the app pick a free photo, or clear. */
function MediaSlot({
  projectId,
  assetId,
  onSet,
  library,
  sceneText,
  inUse,
  topic,
  onClipDuration,
}: {
  projectId: string;
  assetId: string | null;
  onSet: (id: string | null) => void;
  library: UploadedAsset[];
  /** What the scene shows (its visual description, else its words): used to find a photo. */
  sceneText: string;
  /** Library works already on scenes of this video: never picked again. */
  inUse: string[];
  /** The video's topic, a second hint for matching. */
  topic: string;
  onClipDuration: (sec: number | null) => void;
}) {
  const toast = useUI((s) => s.toast);
  const qc = useQueryClient();
  const [tried, setTried] = useState<string[]>([]);
  const [pick, setPick] = useState<AutoPick | null>(null);
  const autoPick = useMutation({
    mutationFn: () => api.post<AutoPick>('/stock-images/auto-pick', { projectId, sceneText, exclude: [...new Set([...tried, ...inUse])].slice(-100) }),
    onSuccess: (r) => {
      setTried((t) => [...t, r.image.id]);
      setPick(r);
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const importChosen = useMutation({
    mutationFn: (image: { id: string; title: string }) =>
      api.post<{ jobId: string }>('/stock-images/import', { projectId, externalId: image.id, publicDomainOnly: true }).then((r) => ({ jobId: r.jobId, image })),
    onSuccess: (r) => {
      setTried((t) => [...t, r.image.id]);
      setPick(r);
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const [showMatches, setShowMatches] = useState(false);
  const matches = useQuery({
    queryKey: ['scene-matches', projectId, sceneText, topic],
    queryFn: () => api.post<Suggestions>('/stock-images/suggest', { projectId, sceneText, topic, exclude: inUse.slice(-100) }),
    enabled: showMatches && !!sceneText,
    staleTime: 10 * 60_000,
    retry: false,
  });
  useJob(pick?.jobId, (st) => {
    const done = pick;
    setPick(null);
    if (st.status !== 'COMPLETED' || !done) return toast('error', st.error ?? 'The photo could not be added');
    void api
      .get<{ assetId: string }>(`/stock-images/imported/${done.image.id}?projectId=${projectId}`)
      .then((a) => {
        onSet(a.assetId);
        void qc.invalidateQueries({ queryKey: ['assets', projectId] });
        toast('success', `Public domain photo: “${done.image.title}”`);
      })
      .catch((e: unknown) => toast('error', errorText(e)));
  });
  const finding = autoPick.isPending || importChosen.isPending || pick !== null;
  const rights = rightsOf(
    library.find((a) => a.id === assetId),
    assetId,
  );
  const inputId = useId();
  const [over, setOver] = useState(false);
  const [state, setState] = useState<'idle' | 'uploading' | 'scanning'>('idle');

  const upload = async (f: File) => {
    const problem = visualFileProblem(f);
    if (problem) return toast('error', problem);
    setState('uploading');
    try {
      let a = await uploadAsset(projectId, f, { tags: ['scene'] });
      // With malware scanning on, wait (briefly) until the file is cleared before using it.
      for (let i = 0; !a.confirmed && a.scanStatus === 'PENDING' && i < 40; i++) {
        setState('scanning');
        await new Promise((r) => setTimeout(r, 3000));
        a = (await api.get<UploadedAsset[]>(`/assets?projectId=${projectId}&include=scanning`)).find((x) => x.id === a.id) ?? a;
      }
      if (!a.confirmed)
        throw new Error(a.scanStatus === 'INFECTED' ? 'Blocked: malware found' : 'The file could not be checked yet — try again from the library');
      onSet(a.id);
    } catch (e) {
      toast('error', errorText(e));
    } finally {
      setState('idle');
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const id = e.dataTransfer.getData(ASSET_DRAG_TYPE);
    if (id) return onSet(id);
    const f = e.dataTransfer.files[0];
    if (f) void upload(f);
  };

  return (
    <div className="space-y-2">
      <div
        onDragOver={(e) => {
          const t = [...e.dataTransfer.types];
          if (t.includes(ASSET_DRAG_TYPE) || t.includes('Files')) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`relative aspect-[9/16] w-full overflow-hidden rounded-lg border-2 ${over ? 'border-brand' : 'border-dashed border-line'} bg-slate-100`}
      >
        {assetId ? (
          <AssetThumb id={assetId} onDuration={onClipDuration} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center p-2 text-center text-xs text-muted">
            <span aria-hidden="true" className="text-xl">
              ✨
            </span>
            Template motion
            <span className="mt-1">Drop a photo or clip</span>
          </div>
        )}
        {state !== 'idle' && (
          <div className="absolute inset-0 flex items-center justify-center bg-white/70 text-xs font-medium" aria-live="polite">
            {state === 'uploading' ? 'Uploading…' : 'Safety check…'}
          </div>
        )}
      </div>
      <span title={rights.title}>
        <Badge tone={rights.tone}>{rights.label}</Badge>
      </span>
      <button
        type="button"
        disabled={finding || !sceneText}
        onClick={() => autoPick.mutate()}
        className="w-full rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-60"
        title="The app finds a public domain photo (no copyright, no credit needed) that matches this scene"
      >
        {finding ? 'Finding a photo…' : assetId ? '✨ Another free photo' : '✨ Free photo for this scene'}
      </button>
      <div className="flex flex-wrap gap-1">
        <label htmlFor={inputId} className="cursor-pointer rounded-md border border-line bg-white px-2 py-1 text-xs hover:bg-slate-50">
          Upload
        </label>
        <input
          id={inputId}
          type="file"
          accept={VISUAL_MIME.join(',')}
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
            e.target.value = '';
          }}
        />
        {assetId && (
          <button type="button" onClick={() => onSet(null)} className="rounded-md px-2 py-1 text-xs text-rose-700 hover:bg-rose-50">
            Remove
          </button>
        )}
      </div>
      <button
        type="button"
        aria-expanded={showMatches}
        onClick={() => setShowMatches(!showMatches)}
        className="w-full rounded-md border border-line bg-white px-2 py-1 text-xs hover:bg-slate-50"
      >
        {showMatches ? 'Hide matches' : 'Matching photos'}
      </button>
      {showMatches && (
        <div className="space-y-1.5 rounded-md border border-line bg-slate-50 p-1.5 text-[11px]">
          {matches.isLoading ? (
            <p className="text-muted">Looking for matches…</p>
          ) : matches.error ? (
            <p className="text-rose-700">{errorText(matches.error)}</p>
          ) : (
            <>
              {!!matches.data?.library.length && (
                <>
                  <p className="font-medium">Your media</p>
                  <div className="grid grid-cols-2 gap-1">
                    {matches.data.library.map((m) => (
                      <button
                        key={m.assetId}
                        type="button"
                        title={m.tags.filter((t) => t !== 'upload' && t !== 'scene' && t !== 'stock').join(', ')}
                        onClick={() => onSet(m.assetId)}
                        className={`aspect-[9/16] overflow-hidden rounded border-2 ${m.assetId === assetId ? 'border-brand' : 'border-transparent hover:border-emerald-400'}`}
                      >
                        <AssetThumb id={m.assetId} />
                      </button>
                    ))}
                  </div>
                </>
              )}
              {!!matches.data?.stock.length && (
                <>
                  <p className="font-medium">Free, public domain</p>
                  <div className="grid grid-cols-2 gap-1">
                    {matches.data.stock.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        disabled={finding}
                        title={`${plainTitle(m.title)} · ${m.license.toUpperCase()}${m.source ? ` · ${m.source}` : ''}`}
                        onClick={() => importChosen.mutate({ id: m.id, title: m.title })}
                        className="aspect-[9/16] overflow-hidden rounded border-2 border-transparent hover:border-emerald-400 disabled:opacity-50"
                      >
                        {m.thumbnailUrl ? (
                          <img
                            src={m.thumbnailUrl}
                            alt={plainTitle(m.title)}
                            className="h-full w-full object-cover"
                            loading="lazy"
                            // A thumbnail the source no longer serves: hide the tile rather than show a broken image.
                            onError={(e) => e.currentTarget.closest('button')?.classList.add('hidden')}
                          />
                        ) : (
                          <span className="line-clamp-3 break-words p-1">{plainTitle(m.title)}</span>
                        )}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {matches.data?.stockNote && <p className="text-amber-800">{matches.data.stockNote}</p>}
              {matches.data && !matches.data.library.length && !matches.data.stock.length && (
                <p className="text-muted">Nothing matches this scene yet. Upload your own, or keep the animated background.</p>
              )}
            </>
          )}
        </div>
      )}
      <details className="text-[11px]">
        <summary className="cursor-pointer text-muted">All my media</summary>
        <select className="input mt-1 py-1 text-xs" aria-label="Choose from all my media" value={assetId ?? ''} onChange={(e) => onSet(e.target.value || null)}>
          <option value="">— Animated background —</option>
          {library.map((a) => (
            <option key={a.id} value={a.id}>
              {a.type === 'VIDEO' ? '▶ ' : ''}
              {a.tags.filter((t) => t !== 'upload' && t !== 'scene' && t !== 'stock').join(', ') || a.mimeType.replace(/^\w+\//, '').toUpperCase()}
            </option>
          ))}
        </select>
      </details>
    </div>
  );
}

/**
 * Phase 10 — scene editor: per-scene photo/clip (drag, upload, library), on-screen text, length and
 * transition. Saving asks whether to update the current revision (while it is not approved or posted)
 * or render a new one; an approved or posted revision never changes.
 */
export function SceneEditor({
  scenes,
  projectId,
  rendering,
  onRender,
  targetSec,
  topic = '',
}: {
  scenes: Scene[];
  projectId: string;
  rendering: boolean;
  onRender: (edits: SceneEdits) => void;
  /** The video's length; the scenes must add up to about this. Defaults to the rendered total. */
  targetSec?: number | null;
  topic?: string;
}) {
  const [edits, setEdits] = useState<SceneEdits>({});
  // Auto timing: scene lengths follow their words (re-timed on every narration change); off = set by hand.
  const [auto, setAuto] = useState(true);
  const [clipSec, setClipSec] = useState<Record<number, number | null>>({});
  const library = useQuery({
    queryKey: ['assets', projectId, 'visuals'],
    queryFn: async () => {
      const [img, vid] = await Promise.all([
        api.get<UploadedAsset[]>(`/assets?projectId=${projectId}&type=IMAGE`),
        api.get<UploadedAsset[]>(`/assets?projectId=${projectId}&type=VIDEO`),
      ]);
      // Rendered videos are VIDEO assets too, but not media to reuse in scenes.
      return [...img, ...vid.filter((v) => v.provider !== 'ffmpeg')];
    },
  });

  const changed = Object.keys(edits).length;
  const merged = scenes.map((s) => ({ ...s, ...(edits[s.order] ?? {}) }));
  const target = targetSec && targetSec > 0 ? targetSec : Math.round(scenes.reduce((n, s) => n + s.durationSec, 0) * 10) / 10;
  const issues = checkSceneTiming(
    merged.map((s) => ({ order: s.order, durationSec: s.durationSec, narration: s.narration, clipSec: s.assetId ? (clipSec[s.order] ?? null) : null })),
    target,
    // Like the server: words are only checked on scenes whose words or length were changed here.
    {
      checkNarration: new Set(
        Object.entries(edits)
          .filter(([, e]) => e.narration !== undefined || e.durationSec !== undefined)
          .map(([o]) => Number(o)),
      ),
    },
  );
  const blocking = issues.filter((i) => i.level === 'error');
  // When the words alone need more than the video allows, no re-timing helps: say so instead.
  const wordsNeed = Math.round(merged.reduce((n, s) => n + Math.max(MIN_SCENE_SECONDS, speechSeconds(s.narration)), 0) * 2) / 2;
  const tooManyWords = wordsNeed > durationWindow(target).max;
  /** The edits re-timed: by words (each scene its narration + a pause, as rendered) or stretched to the video length. */
  const retimed = (from: SceneEdits, how: 'words' | 'length' = 'words'): SceneEdits => {
    const all = scenes.map((s) => ({ ...s, ...(from[s.order] ?? {}) }));
    // words: each scene its words + a pause (as rendered). length: stretch to the video length.
    const fitted = how === 'words' ? autoTiming(all) : fitNarration(fitToDuration(all, target), target);
    const next: SceneEdits = { ...from };
    for (const f of fitted) {
      const base = scenes.find((s) => s.order === f.order)!;
      const { durationSec: _old, ...rest } = next[f.order] ?? {};
      const e: Partial<Scene> = f.durationSec === base.durationSec ? rest : { ...rest, durationSec: f.durationSec };
      if (Object.keys(e).length) next[f.order] = e;
      else delete next[f.order];
    }
    return next;
  };
  const fit = () => setEdits(retimed(edits, auto ? 'words' : 'length'));
  // Library works shown in this video now (and before any edits), so "another photo" is really another.
  const inUse = [...scenes, ...merged].map((s) => library.data?.find((a) => a.id === s.assetId)?.generation?.stock?.externalId).filter((x): x is string => !!x);
  const total = merged.reduce((n, s) => n + s.durationSec, 0);
  const set = (order: number, patch: Partial<Scene>) => {
    const base = scenes.find((s) => s.order === order)!;
    const next = { ...(edits[order] ?? {}), ...patch };
    // Drop fields that are back to their rendered value, so "no change" really means none.
    for (const k of Object.keys(next) as (keyof Scene)[]) if (next[k] === base[k]) delete next[k];
    const all = { ...edits, [order]: next };
    if (!Object.keys(next).length) delete all[order];
    // Auto timing: new words re-time the scenes straight away.
    setEdits(auto && patch.narration !== undefined ? retimed(all) : all);
  };

  return (
    <Card
      title="Scene editor"
      actions={
        <div className="flex items-center gap-2">
          {changed > 0 && (
            <Button variant="ghost" onClick={() => setEdits({})}>
              Discard
            </Button>
          )}
          <Button disabled={!changed || blocking.length > 0} title={blocking[0]?.message} loading={rendering} onClick={() => onRender(edits)}>
            {changed ? `Save & render (${changed} scene${changed > 1 ? 's' : ''} changed)` : 'No changes'}
          </Button>
        </div>
      }
    >
      <div className="mb-1 flex h-3 overflow-hidden rounded-full" aria-hidden="true">
        {merged.map((s, i) => (
          <div
            key={s.id}
            style={{ flex: s.durationSec }}
            className={`${s.assetId ? 'bg-emerald-400' : i % 2 ? 'bg-indigo-300' : 'bg-indigo-500'} ${edits[s.order] ? 'opacity-60' : ''}`}
          />
        ))}
      </div>
      <p className="mb-4 text-xs text-muted">
        {merged.length} scenes · {total.toFixed(1)} s · green = a photo or clip. Drag tiles from “Your photos & videos” onto a scene, upload directly, or press
        “Free photo” and the app picks a public domain one (no copyright, no credit needed). Each scene shows where its picture comes from.
      </p>
      <div
        className={`mb-4 rounded-lg border p-3 text-xs ${blocking.length ? 'border-rose-300 bg-rose-50' : issues.length ? 'border-amber-300 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}
        role="status"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">
            Timing: {total.toFixed(1)} s of {target} s{!issues.length && ' — fits'}
          </span>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={auto}
              onChange={(e) => {
                setAuto(e.target.checked);
                if (e.target.checked) fit();
              }}
            />
            Auto timing — scene lengths follow the words
          </label>
          {!auto && !tooManyWords && (issues.some((i) => i.scene === null) || blocking.length > 0) && (
            <Button variant="secondary" onClick={fit}>
              Fit to {target} s
            </Button>
          )}
        </div>
        {tooManyWords && blocking.length > 0 && (
          <p className="mt-1.5 font-medium text-rose-900">
            The words need about {wordsNeed} s when read aloud, more than this {target} s video. Shorten some narration, or press “↻ Re-create” at the top to
            make it longer.
          </p>
        )}
        {issues.length > 0 && (
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
            {issues.map((i) => (
              <li key={`${i.scene}-${i.message}`} className={i.level === 'error' ? 'text-rose-800' : 'text-amber-900'}>
                {i.message}
              </li>
            ))}
          </ul>
        )}
      </div>
      <ol className="grid gap-4 md:grid-cols-2">
        {merged.map((s) => {
          const locked = s.claimIds.length > 0;
          return (
            <li key={s.id} className={`rounded-xl border p-3 ${edits[s.order] ? 'border-brand' : 'border-line'}`}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">Scene {s.order}</span>
                <div className="flex gap-1">
                  {locked && <Badge tone="green">verified</Badge>}
                  {edits[s.order] && <Badge tone="blue">edited</Badge>}
                </div>
              </div>
              <div className="grid grid-cols-[110px_1fr] gap-3">
                <MediaSlot
                  projectId={projectId}
                  assetId={s.assetId}
                  library={library.data ?? []}
                  sceneText={s.visualPrompt || s.onScreenText || s.narration}
                  inUse={inUse}
                  topic={topic}
                  onClipDuration={(sec) => setClipSec((c) => (c[s.order] === sec ? c : { ...c, [s.order]: sec }))}
                  onSet={(id) => set(s.order, { assetId: id, mode: id ? 'USER_ASSET' : 'TEMPLATE_MOTION' })}
                />
                <div className="min-w-0 space-y-2">
                  <label className="block text-xs text-muted">
                    Narration {locked && '(states verified facts — change it in the script)'}
                    <textarea
                      className="input mt-0.5 min-h-16 text-xs"
                      value={s.narration}
                      readOnly={locked}
                      onChange={(e) => set(s.order, { narration: e.target.value })}
                    />
                  </label>
                  <label className="block text-xs text-muted">
                    On-screen text
                    <input
                      className="input mt-0.5 py-1 text-xs"
                      maxLength={200}
                      value={s.onScreenText ?? ''}
                      onChange={(e) => set(s.order, { onScreenText: e.target.value })}
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-xs text-muted">
                      Seconds
                      <input
                        type="number"
                        min={1}
                        max={120}
                        step={0.5}
                        className="input mt-0.5 py-1 text-xs disabled:bg-slate-50 disabled:text-muted"
                        disabled={auto}
                        title={auto ? 'Set by Auto timing — turn it off above to set seconds yourself' : undefined}
                        value={s.durationSec}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (Number.isFinite(n) && n > 0 && n <= 120) set(s.order, { durationSec: n });
                        }}
                      />
                      <span className="mt-0.5 block text-[11px]">
                        {auto
                          ? `Auto · words ≈ ${speechSeconds(s.narration)} s`
                          : speechSeconds(s.narration) > s.durationSec + 0.2
                            ? `Words ≈ ${speechSeconds(s.narration)} s — will be lengthened to fit`
                            : `Words ≈ ${speechSeconds(s.narration)} s`}
                      </span>
                    </label>
                    <label className="block text-xs text-muted">
                      Transition
                      <select className="input mt-0.5 py-1 text-xs" value={s.transition ?? ''} onChange={(e) => set(s.order, { transition: e.target.value })}>
                        {TRANSITIONS.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                        {s.transition && !TRANSITIONS.some((t) => t.value === s.transition) && <option value={s.transition}>{s.transition}</option>}
                      </select>
                    </label>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
