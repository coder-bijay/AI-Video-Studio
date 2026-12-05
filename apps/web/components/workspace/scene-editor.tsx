'use client';
import { useQuery } from '@tanstack/react-query';
import { useId, useState, type DragEvent } from 'react';
import { ASSET_DRAG_TYPE, AssetThumb } from '@/components/media-tray';
import { Badge, Button, Card } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import { uploadAsset, visualFileProblem, VISUAL_MIME, type UploadedAsset } from '@/lib/upload';
import type { Scene } from './types';

export type SceneEdits = Record<number, Partial<Scene>>;

const TRANSITIONS = [
  { value: '', label: 'Template default' },
  { value: 'fade', label: 'Fade' },
  { value: 'cut', label: 'Cut' },
];

/** One scene's media slot: drop a tile or a file, upload, pick from the library, or clear. */
function MediaSlot({
  projectId,
  assetId,
  onSet,
  library,
}: {
  projectId: string;
  assetId: string | null;
  onSet: (id: string | null) => void;
  library: UploadedAsset[];
}) {
  const toast = useUI((s) => s.toast);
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
      if (!a.confirmed) throw new Error(a.scanStatus === 'INFECTED' ? 'Blocked: malware found' : 'The file could not be checked yet — try again from the library');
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
          <AssetThumb id={assetId} />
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
      <select className="input py-1 text-xs" aria-label="Choose from library" value={assetId ?? ''} onChange={(e) => onSet(e.target.value || null)}>
        <option value="">— Template motion —</option>
        {library.map((a) => (
          <option key={a.id} value={a.id}>
            {a.type === 'VIDEO' ? '▶ ' : ''}
            {a.tags.filter((t) => t !== 'upload' && t !== 'scene').join(', ') || a.mimeType.replace(/^\w+\//, '').toUpperCase()} · {a.id.slice(-5)}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Phase 10 — scene editor: per-scene photo/clip (drag, upload, library), on-screen text, length and
 * transition. Edits never change a rendered revision; they render a new one that needs its own approval.
 */
export function SceneEditor({
  scenes,
  projectId,
  nextRevision,
  rendering,
  onRender,
}: {
  scenes: Scene[];
  projectId: string;
  nextRevision: number;
  rendering: boolean;
  onRender: (edits: SceneEdits) => void;
}) {
  const [edits, setEdits] = useState<SceneEdits>({});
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
  const total = merged.reduce((n, s) => n + s.durationSec, 0);
  const set = (order: number, patch: Partial<Scene>) => {
    const base = scenes.find((s) => s.order === order)!;
    const next = { ...(edits[order] ?? {}), ...patch };
    // Drop fields that are back to their rendered value, so "no change" really means none.
    for (const k of Object.keys(next) as (keyof Scene)[]) if (next[k] === base[k]) delete next[k];
    const all = { ...edits, [order]: next };
    if (!Object.keys(next).length) delete all[order];
    setEdits(all);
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
          <Button disabled={!changed} loading={rendering} onClick={() => onRender(edits)}>
            {changed ? `Render revision ${nextRevision} (${changed} scene${changed > 1 ? 's' : ''} changed)` : 'No changes'}
          </Button>
        </div>
      }
    >
      <div className="mb-1 flex h-3 overflow-hidden rounded-full" aria-hidden="true">
        {merged.map((s, i) => (
          <div key={s.id} style={{ flex: s.durationSec }} className={`${s.assetId ? 'bg-emerald-400' : i % 2 ? 'bg-indigo-300' : 'bg-indigo-500'} ${edits[s.order] ? 'opacity-60' : ''}`} />
        ))}
      </div>
      <p className="mb-4 text-xs text-muted">
        {merged.length} scenes · {total.toFixed(1)} s · green = your photo/clip. Drag tiles from “Your photos & videos” onto a scene, or upload directly.
      </p>
      <ol className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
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
              <div className="grid grid-cols-[96px_1fr] gap-3">
                <MediaSlot projectId={projectId} assetId={s.assetId} library={library.data ?? []} onSet={(id) => set(s.order, { assetId: id, mode: id ? 'USER_ASSET' : 'TEMPLATE_MOTION' })} />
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
                    <input className="input mt-0.5 py-1 text-xs" maxLength={200} value={s.onScreenText ?? ''} onChange={(e) => set(s.order, { onScreenText: e.target.value })} />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-xs text-muted">
                      Seconds
                      <input
                        type="number"
                        min={1}
                        max={120}
                        step={0.5}
                        className="input mt-0.5 py-1 text-xs"
                        value={s.durationSec}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (n > 0 && n <= 120) set(s.order, { durationSec: n });
                        }}
                      />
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
