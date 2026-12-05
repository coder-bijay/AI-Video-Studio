'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { api } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import { uploadAsset, useAssetUrl, visualFileProblem, VISUAL_MIME, type UploadedAsset } from '@/lib/upload';

/** Drag payload for moving a media tile onto a scene. */
export const ASSET_DRAG_TYPE = 'application/x-avs-asset';

interface Pending {
  key: string;
  seq: number;
  name: string;
  preview: string;
  isVideo: boolean;
  state: 'uploading' | 'scanning' | 'failed';
  assetId?: string;
  error?: string;
}

/**
 * Inserts an upload where it was picked, not where it finished: uploads complete in any order,
 * so each carries the sequence number it was selected with.
 */
export function insertBySeq(value: readonly string[], id: string, seq: number, seqOf: ReadonlyMap<string, number>): string[] {
  if (value.includes(id)) return [...value];
  const at = value.findIndex((v) => (seqOf.get(v) ?? -1) > seq);
  return at === -1 ? [...value, id] : [...value.slice(0, at), id, ...value.slice(at)];
}

/** Thumbnail for a stored photo or clip. */
export function AssetThumb({
  id,
  className = '',
  onDuration,
}: {
  id: string;
  className?: string;
  /** Clips: their length in seconds, once known. */ onDuration?: (sec: number) => void;
}) {
  const url = useAssetUrl(id);
  const mimeType = url.data?.mimeType;
  const cls = `h-full w-full object-cover ${className}`;
  if (!url.data) return <div className={`h-full w-full animate-pulse bg-slate-200 ${className}`} aria-hidden="true" />;
  return mimeType?.startsWith('video/') ? (
    <video
      src={url.data.url}
      muted
      playsInline
      preload="metadata"
      className={cls}
      aria-hidden="true"
      onLoadedMetadata={(e) => {
        const d = e.currentTarget.duration;
        if (onDuration && Number.isFinite(d) && d > 0) onDuration(Math.round(d * 10) / 10);
      }}
    />
  ) : (
    <img src={url.data.url} alt="" className={cls} />
  );
}

/**
 * Phase 10 — "your photos & videos" for a video: drop or pick files, they upload straight away
 * (and wait for the malware scan when it is on), then appear as ordered tiles. Tiles can be
 * reordered, removed, and dragged onto a scene in the scene editor.
 */
export function MediaTray({
  projectId,
  value,
  onChange,
  onBusyChange,
  compact,
}: {
  projectId: string;
  value: string[];
  onChange: (ids: string[]) => void;
  onBusyChange?: (busy: boolean) => void;
  compact?: boolean;
}) {
  const toast = useUI((s) => s.toast);
  const qc = useQueryClient();
  const inputId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [over, setOver] = useState(false);
  const latest = useRef(value);
  const seq = useRef(0);
  const seqOf = useRef(new Map<string, number>());
  const place = (id: string, n: number) => {
    seqOf.current.set(id, n);
    latest.current = insertBySeq(latest.current, id, n, seqOf.current);
    onChange(latest.current);
  };
  latest.current = value;

  // Metadata (type) for tiles, and scan progress for uploads waiting on the malware scan.
  const scanning = pending.some((p) => p.state === 'scanning');
  const assets = useQuery({
    queryKey: ['assets', projectId, 'tray'],
    queryFn: () => api.get<UploadedAsset[]>(`/assets?projectId=${projectId}&include=scanning`),
    enabled: !!projectId,
    refetchInterval: scanning ? 3000 : false,
  });
  const byId = new Map((assets.data ?? []).map((a) => [a.id, a]));

  useEffect(() => {
    if (!assets.data) return;
    const ready: { id: string; seq: number }[] = [];
    setPending((list) =>
      list.flatMap((p) => {
        const a = p.state === 'scanning' && p.assetId ? byId.get(p.assetId) : undefined;
        if (!a) return [p];
        if (a.confirmed) {
          ready.push({ id: a.id, seq: p.seq });
          URL.revokeObjectURL(p.preview);
          return [];
        }
        if (a.scanStatus === 'INFECTED' || a.scanStatus === 'FAILED')
          return [{ ...p, state: 'failed' as const, error: a.scanStatus === 'INFECTED' ? 'Blocked: malware found' : 'Could not be checked' }];
        return [p];
      }),
    );
    for (const r of ready) place(r.id, r.seq);
    // byId is derived from assets.data.
  }, [assets.data]);

  const busy = pending.some((p) => p.state !== 'failed');
  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange]);

  const add = (files: FileList | File[]) => {
    for (const f of [...files]) {
      const problem = visualFileProblem(f);
      if (problem) {
        toast('error', problem);
        continue;
      }
      const key = `${f.name}-${f.size}-${Math.random().toString(36).slice(2)}`;
      const n = seq.current++;
      setPending((l) => [...l, { key, seq: n, name: f.name, preview: URL.createObjectURL(f), isVideo: f.type.startsWith('video/'), state: 'uploading' }]);
      uploadAsset(projectId, f, { tags: ['upload'] })
        .then((a) => {
          if (a.confirmed) {
            setPending((l) => l.filter((p) => (p.key === key ? (URL.revokeObjectURL(p.preview), false) : true)));
            place(a.id, n);
          } else {
            setPending((l) => l.map((p) => (p.key === key ? { ...p, state: 'scanning', assetId: a.id } : p)));
          }
          void assets.refetch();
        })
        .catch((e: unknown) => setPending((l) => l.map((p) => (p.key === key ? { ...p, state: 'failed', error: errorText(e) } : p))));
    }
  };

  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= value.length) return;
    const next = [...value];
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange(next);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const moved = e.dataTransfer.getData('text/x-avs-tile');
    if (moved) return;
    if (e.dataTransfer.files.length) add(e.dataTransfer.files);
  };

  const tile = 'relative aspect-[9/16] overflow-hidden rounded-lg border border-line bg-slate-100';

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          if ([...e.dataTransfer.types].includes('Files')) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 text-center transition ${compact ? 'py-4' : 'py-8'} ${over ? 'border-brand bg-brand-soft' : 'border-line bg-white'}`}
      >
        <span aria-hidden="true" className="text-2xl">
          🖼️ 🎞️
        </span>
        <p className="text-sm font-medium">Drop your photos and video clips here</p>
        <p className="text-xs text-muted">PNG, JPEG, WebP or MP4 · they appear in your scenes in this order</p>
        <label htmlFor={inputId} className="mt-2 cursor-pointer rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50">
          Choose files
        </label>
        <input
          id={inputId}
          ref={fileRef}
          type="file"
          multiple
          accept={VISUAL_MIME.join(',')}
          className="sr-only"
          onChange={(e) => {
            if (e.target.files) add(e.target.files);
            if (fileRef.current) fileRef.current.value = '';
          }}
        />
      </div>

      {(value.length > 0 || pending.length > 0) && (
        <ol className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-6" aria-label="Your photos and videos, in scene order">
          {value.map((id, i) => {
            const isVideo = qc.getQueryData<{ mimeType: string }>(['asset-url', id])?.mimeType.startsWith('video/');
            return (
              <li
                key={id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(ASSET_DRAG_TYPE, id);
                  e.dataTransfer.setData('text/x-avs-tile', String(i));
                  e.dataTransfer.effectAllowed = 'copyMove';
                }}
                onDragOver={(e) => {
                  if ([...e.dataTransfer.types].includes('text/x-avs-tile')) e.preventDefault();
                }}
                onDrop={(e) => {
                  const from = Number(e.dataTransfer.getData('text/x-avs-tile'));
                  if (Number.isNaN(from) || from === i) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const next = [...value];
                  const [m] = next.splice(from, 1);
                  next.splice(i, 0, m!);
                  onChange(next);
                }}
                className={`${tile} group cursor-grab`}
              >
                <AssetThumb id={id} />
                <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 text-xs text-white">
                  {i + 1}
                  {isVideo ? ' ▶' : ''}
                </span>
                <div className="absolute inset-x-1 bottom-1 flex justify-between gap-1 opacity-100 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                  <button
                    type="button"
                    onClick={() => move(i, -1)}
                    disabled={i === 0}
                    aria-label={`Move item ${i + 1} earlier`}
                    className="rounded bg-white/90 px-1.5 text-xs disabled:opacity-30"
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    onClick={() => onChange(value.filter((x) => x !== id))}
                    aria-label={`Remove item ${i + 1}`}
                    className="rounded bg-white/90 px-1.5 text-xs text-rose-700"
                  >
                    ✕
                  </button>
                  <button
                    type="button"
                    onClick={() => move(i, 1)}
                    disabled={i === value.length - 1}
                    aria-label={`Move item ${i + 1} later`}
                    className="rounded bg-white/90 px-1.5 text-xs disabled:opacity-30"
                  >
                    →
                  </button>
                </div>
              </li>
            );
          })}
          {pending.map((p) => (
            <li key={p.key} className={tile} aria-live="polite">
              {p.isVideo ? (
                <video src={p.preview} muted className="h-full w-full object-cover opacity-50" />
              ) : (
                <img src={p.preview} alt="" className="h-full w-full object-cover opacity-50" />
              )}
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-1 text-center text-xs">
                {p.state === 'failed' ? (
                  <>
                    <span className="rounded bg-rose-600 px-1.5 py-0.5 text-white">{p.error ?? 'Failed'}</span>
                    <button type="button" className="rounded bg-white/90 px-1.5" onClick={() => setPending((l) => l.filter((x) => x.key !== p.key))}>
                      Dismiss
                    </button>
                  </>
                ) : (
                  <span className="rounded bg-white/90 px-1.5 py-0.5">{p.state === 'uploading' ? 'Uploading…' : 'Safety check…'}</span>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
