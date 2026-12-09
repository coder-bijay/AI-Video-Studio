'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from '@/components/icons';
import { StockSearch } from '@/components/stock-search';
import { Badge, Button, ConfirmDialog, Dialog, ErrorBox, Loading } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import { uploadAsset, useAssetUrl } from '@/lib/upload';

interface Asset {
  id: string;
  type: 'IMAGE' | 'VIDEO' | 'AUDIO' | 'SUBTITLE' | string;
  mimeType: string;
  size: number;
  provider: string | null;
  model: string | null;
  prompt: string | null;
  license: string | null;
  sourceUrl: string | null;
  tags: string[];
  confirmed: boolean;
  scanStatus: 'NOT_SCANNED' | 'PENDING' | 'CLEAN' | 'INFECTED' | 'FAILED';
  scanResult: string | null;
  generation: { stock?: { attribution?: string; creator?: string | null; landingUrl?: string | null; attributionRequired?: boolean } } | null;
  createdAt: string;
  projectId: string | null;
  /** Video scenes using this file (any revision). */
  _count?: { scenes: number };
}
interface Project {
  id: string;
  name: string;
}

/** Files the studio writes itself (renders, captions, narration): shown, never deleted from here. */
const STUDIO_PROVIDERS = new Set(['ffmpeg', 'avs', 'elevenlabs']);
const isStudio = (a: Asset) => !!a.provider && STUDIO_PROVIDERS.has(a.provider);
const isAi = (a: Asset) => a.license === 'AI-generated';
/** Pictures the app found (free stock) or made (AI) for you, as opposed to your own uploads. */
const isFound = (a: Asset) => !isStudio(a) && (a.provider === 'openverse' || isAi(a));
const usedIn = (a: Asset) => a._count?.scenes ?? 0;
const origin = (a: Asset) =>
  isAi(a)
    ? a.type === 'VIDEO'
      ? 'AI clip'
      : 'AI picture'
    : a.provider === 'openverse'
      ? 'Free stock photo'
      : a.provider === 'ffmpeg'
        ? 'Rendered video'
        : a.provider === 'avs'
          ? 'Captions file'
          : a.provider === 'elevenlabs'
            ? 'Narration'
            : 'Your upload';
const usable = (a: Asset) => a.confirmed && (a.scanStatus === 'CLEAN' || a.scanStatus === 'NOT_SCANNED');
const blocked = (a: Asset) => a.scanStatus === 'INFECTED' || a.scanStatus === 'FAILED';
const fmtSize = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

const PICTURE_KINDS = [
  { id: '', label: 'All' },
  { id: 'IMAGE', label: 'Photos' },
  { id: 'VIDEO', label: 'Videos' },
] as const;
const STUDIO_KINDS = [
  { id: '', label: 'All' },
  { id: 'VIDEO', label: 'Videos' },
  { id: 'AUDIO', label: 'Narration' },
  { id: 'SUBTITLE', label: 'Captions' },
] as const;

type Tab = 'mine' | 'found' | 'stock' | 'studio';

/** What the upload endpoint accepts (kept in step with ALLOWED_UPLOAD_MIME in @avs/storage). */
const UPLOAD_MIME = ['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'audio/mpeg', 'audio/wav', 'text/vtt'];
const MAX_BYTES = 500 * 1024 * 1024;

/**
 * Phase 8/10 — Photos & clips: the pictures and clips your videos are built from. Uploads, free
 * stock photos and AI pictures can all be placed in scenes; the studio's own output files are kept
 * apart so they never get in the way.
 */
export default function MediaPage() {
  const router = useRouter();
  const toast = useUI((s) => s.toast);
  const [tab, setTab] = useState<Tab>('mine');
  const [kind, setKind] = useState('');
  const [projectId, setProjectId] = useState('');
  const [q, setQ] = useState('');
  const [preview, setPreview] = useState<Asset | null>(null);
  const [toDelete, setToDelete] = useState<Asset | null>(null);

  const projects = useQuery({ queryKey: ['projects-all'], queryFn: () => api.get<{ items: Project[] }>('/projects?take=100') });
  const assets = useQuery({
    queryKey: ['assets', 'library'],
    queryFn: () => api.get<Asset[]>('/assets?include=scanning'),
    // Uploads being scanned for malware turn usable (or are refused) shortly; keep the list fresh meanwhile.
    refetchInterval: (query) => (query.state.data?.some((a) => a.scanStatus === 'PENDING') ? 4000 : false),
  });
  const projectName = useMemo(() => new Map((projects.data?.items ?? []).map((p) => [p.id, p.name])), [projects.data]);

  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/assets/${id}`),
    onSuccess: () => {
      toast('success', 'Deleted');
      setToDelete(null);
      setPreview(null);
      void assets.refetch();
    },
    onError: (e) => {
      toast('error', /used by a video/i.test(errorText(e)) ? 'This file is used in a video, so it can’t be deleted.' : errorText(e));
      setToDelete(null);
    },
  });

  const all = assets.data ?? [];
  const mine = all.filter((a) => !isStudio(a) && !isFound(a));
  const found = all.filter(isFound);
  const studio = all.filter(isStudio);
  const source = tab === 'studio' ? studio : tab === 'found' ? found : mine;
  const kinds = tab === 'studio' ? STUDIO_KINDS : PICTURE_KINDS;
  const needle = q.trim().toLowerCase();
  const scoped = source.filter((a) => !projectId || a.projectId === projectId);
  const shown = scoped.filter(
    (a) =>
      (!kind || a.type === kind) &&
      (!needle ||
        a.tags.some((t) => t.toLowerCase().includes(needle)) ||
        (a.license ?? '').toLowerCase().includes(needle) ||
        (a.generation?.stock?.creator ?? '').toLowerCase().includes(needle)),
  );
  const countOf = (k: string) => scoped.filter((a) => !k || a.type === k).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Photos & clips</h1>
        <p className="mt-1 text-sm text-muted">The pictures and clips your videos are built from. Add them once here, then use them in any video.</p>
        <ol className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
          {[
            ['1', 'Add', 'Upload your own photos or clips, or pick free photos.'],
            ['2', 'Use', 'Choose them on “New video”, or swap a scene’s picture in the video editor.'],
            ['3', 'Auto mode', 'Uses a video’s own photos first, then AI or free photos for the rest.'],
          ].map(([n, t, d]) => (
            <li key={n} className="flex gap-2.5 rounded-lg border border-line bg-white p-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand">{n}</span>
              <span>
                <span className="font-medium">{t}</span>
                <span className="block text-xs text-muted">{d}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>

      <div role="tablist" aria-label="Media sections" className="flex flex-wrap gap-1 border-b border-line">
        {(
          [
            ['mine', 'Your uploads', mine.length],
            ['found', 'Found & made for you', found.length],
            ['stock', 'Find free photos', null],
            ['studio', 'Voice & video files', studio.length],
          ] as const
        ).map(([id, label, n]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              setTab(id);
              setKind('');
            }}
            className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition ${tab === id ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'}`}
          >
            {label}
            {n !== null && <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{n}</span>}
          </button>
        ))}
      </div>

      {tab === 'stock' ? (
        <StockSearch
          projects={projects.data?.items ?? []}
          onImported={() => {
            void assets.refetch();
            toast('success', 'Added — see “Found & made for you”');
          }}
        />
      ) : (
        <>
          {tab === 'mine' && <UploadZone projects={projects.data?.items ?? []} defaultProjectId={projectId} onUploaded={() => void assets.refetch()} />}
          {tab === 'found' && (
            <p className="rounded-lg bg-slate-50 px-4 py-3 text-sm text-muted">
              Free stock photos you picked, and pictures auto mode found or made with AI for your scenes. Every one can be reused in any video.
            </p>
          )}
          {tab === 'studio' && (
            <p className="rounded-lg bg-slate-50 px-4 py-3 text-sm text-muted">
              Finished videos, voice-overs and captions the studio made. They belong to their video: preview or download them here, manage them from the video.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by kind">
              {kinds.map((k) => (
                <button
                  key={k.id}
                  aria-pressed={kind === k.id}
                  onClick={() => setKind(k.id)}
                  className={`rounded-full px-3 py-1.5 text-sm ${kind === k.id ? 'bg-brand text-white' : 'bg-white text-slate-600 ring-1 ring-line hover:bg-slate-50'}`}
                >
                  {k.label} <span className={kind === k.id ? 'text-white/80' : 'text-slate-400'}>{countOf(k.id)}</span>
                </button>
              ))}
            </div>
            <div className="ml-auto flex flex-wrap gap-2">
              <div className="w-44">
                <select className="input" aria-label="Filter by project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  <option value="">All projects</option>
                  {projects.data?.items.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="w-60">
                <input
                  className="input"
                  type="search"
                  aria-label="Search tags, licence or creator"
                  placeholder="Search tags, licence, creator…"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </div>
            </div>
          </div>

          {assets.isLoading ? (
            <Loading />
          ) : assets.error ? (
            <ErrorBox error={assets.error} />
          ) : shown.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line px-6 py-14 text-center">
              <p className="font-medium">
                {source.length === 0
                  ? tab === 'mine'
                    ? 'No uploads yet'
                    : tab === 'found'
                      ? 'No found or AI pictures yet'
                      : 'Nothing made yet'
                  : 'Nothing matches'}
              </p>
              <p className="mt-1 text-sm text-muted">
                {source.length === 0
                  ? tab === 'mine'
                    ? 'Drop your photos or clips above.'
                    : tab === 'found'
                      ? 'Pick one under “Find free photos”, or make a video in auto mode.'
                      : 'Finished videos, voice-overs and captions show up here after you make a video.'
                  : 'Try another filter or search.'}
              </p>
              {source.length === 0 && tab !== 'studio' && (
                <Button variant="secondary" className="mt-4" onClick={() => setTab('stock')}>
                  Browse free stock photos
                </Button>
              )}
            </div>
          ) : (
            <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {shown.map((a) => (
                <MediaCard key={a.id} asset={a} project={a.projectId ? projectName.get(a.projectId) : undefined} onOpen={() => setPreview(a)} />
              ))}
            </ul>
          )}
        </>
      )}

      {preview && (
        <PreviewDialog
          asset={preview}
          project={preview.projectId ? projectName.get(preview.projectId) : undefined}
          onClose={() => setPreview(null)}
          onDelete={isStudio(preview) ? undefined : () => setToDelete(preview)}
          onUse={
            !isStudio(preview) && usable(preview) && (preview.type === 'IMAGE' || preview.type === 'VIDEO')
              ? () => router.push(`/create?${new URLSearchParams({ media: preview.id, ...(preview.projectId ? { project: preview.projectId } : {}) })}`)
              : undefined
          }
        />
      )}
      <ConfirmDialog
        open={!!toDelete}
        title="Delete this file?"
        confirmLabel="Delete"
        danger
        loading={remove.isPending}
        onConfirm={() => toDelete && remove.mutate(toDelete.id)}
        onClose={() => setToDelete(null)}
      >
        It is removed from storage and can’t be recovered.
      </ConfirmDialog>
    </div>
  );
}

function Thumb({ asset: a, large }: { asset: Asset; large?: boolean }) {
  const url = useAssetUrl(a.id, usable(a) && (a.type === 'IMAGE' || a.type === 'VIDEO' || (large === true && a.type === 'AUDIO')));
  if (a.scanStatus === 'PENDING')
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-slate-100 text-xs text-muted">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-brand border-t-transparent" aria-hidden="true" />
        Checking file…
      </div>
    );
  if (blocked(a))
    return (
      <div
        className="flex h-full w-full flex-col items-center justify-center gap-1 bg-rose-50 p-3 text-center text-xs text-rose-700"
        title={a.scanResult ?? undefined}
      >
        <span aria-hidden="true" className="text-xl">
          ⛔
        </span>
        {a.scanStatus === 'INFECTED' ? 'Blocked: malware found' : 'Safety scan failed'}
      </div>
    );
  if (a.type === 'AUDIO')
    return large && url.data ? (
      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-indigo-50 to-violet-100 p-6">
        <audio controls src={url.data.url} className="w-full" />
      </div>
    ) : (
      <Placeholder emoji="🎵" label="Audio" />
    );
  if (a.type === 'SUBTITLE') return <Placeholder emoji="💬" label="Subtitles" />;
  if (!url.data) return <div className="h-full w-full animate-pulse bg-slate-200" aria-hidden="true" />;
  if (a.type === 'VIDEO')
    return large ? (
      <video src={url.data.url} controls playsInline className="h-full w-full bg-black object-contain" />
    ) : (
      <video src={url.data.url} muted playsInline preload="metadata" className="h-full w-full object-cover" aria-hidden="true" />
    );
  return <img src={url.data.url} alt="" className={`h-full w-full ${large ? 'bg-slate-900 object-contain' : 'object-cover'}`} />;
}

function Placeholder({ emoji, label }: { emoji: string; label: string }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-gradient-to-br from-slate-50 to-slate-100 text-xs text-muted">
      <span aria-hidden="true" className="text-3xl">
        {emoji}
      </span>
      {label}
    </div>
  );
}

function MediaCard({ asset: a, project, onOpen }: { asset: Asset; project?: string; onOpen: () => void }) {
  const kindLabel = a.type === 'IMAGE' ? 'Photo' : a.type === 'VIDEO' ? 'Video' : a.type === 'AUDIO' ? 'Audio' : 'Subtitles';
  return (
    <li className="group overflow-hidden rounded-xl border border-line bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
      <button onClick={onOpen} className="block w-full text-left" aria-label={`Open ${kindLabel.toLowerCase()} from ${fmtDate(a.createdAt)}`}>
        <div className="relative aspect-[4/5] overflow-hidden bg-slate-100">
          <Thumb asset={a} />
          <span className="absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white">{kindLabel}</span>
          {a.type === 'VIDEO' && usable(a) && (
            <span className="absolute inset-0 flex items-center justify-center opacity-80 transition group-hover:opacity-100" aria-hidden="true">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white">▶</span>
            </span>
          )}
          {usedIn(a) > 0 && (
            <span className="absolute bottom-2 left-2 rounded-full bg-emerald-600/90 px-2 py-0.5 text-[11px] font-medium text-white">Used in a video</span>
          )}
          {a.generation?.stock?.attributionRequired && (
            <span
              className="absolute right-2 top-2 rounded-full bg-amber-400/90 px-2 py-0.5 text-[11px] font-medium text-amber-950"
              title="The creator is credited in the post description"
            >
              Credit
            </span>
          )}
        </div>
        <div className="space-y-1 p-3">
          <p className="truncate text-sm font-medium">{origin(a)}</p>
          {a.tags.length > 0 && <p className="truncate text-xs text-brand">{a.tags.map((t) => `#${t}`).join(' ')}</p>}
          <p className="truncate text-xs text-muted">
            {project ?? 'No project'} · {fmtSize(a.size)}
          </p>
          <p className="text-xs text-slate-400">{fmtDate(a.createdAt)}</p>
        </div>
      </button>
    </li>
  );
}

function PreviewDialog({
  asset: a,
  project,
  onClose,
  onDelete,
  onUse,
}: {
  asset: Asset;
  project?: string;
  onClose: () => void;
  onDelete?: () => void;
  onUse?: () => void;
}) {
  const inUse = usedIn(a) > 0;
  const url = useAssetUrl(a.id, usable(a));
  const stock = a.generation?.stock;
  const rows: [string, ReactNode][] = [
    ['From', origin(a)],
    ['Project', project ?? '—'],
    ['Type', a.mimeType],
    ['Size', fmtSize(a.size)],
    ['Added', fmtDate(a.createdAt)],
    ['Licence / rights', a.license ?? '—'],
    ['Used in videos', inUse ? 'Yes' : 'Not yet'],
  ];
  if (isAi(a) && a.prompt) rows.push(['Made from', <span className="line-clamp-4 text-xs">{a.prompt}</span>]);
  if (stock) rows.push(['Creator', stock.creator ?? 'Unknown']);
  if (a.tags.length) rows.push(['Tags', a.tags.map((t) => `#${t}`).join(' ')]);
  return (
    <Dialog
      open
      size="xl"
      title={origin(a)}
      onClose={onClose}
      footer={
        <>
          {onDelete && (
            <Button
              variant="danger"
              className="mr-auto"
              disabled={inUse}
              title={inUse ? 'Used in a video, so it is kept. Delete the video first to remove it.' : undefined}
              onClick={onDelete}
            >
              Delete
            </Button>
          )}
          {onUse && <Button onClick={onUse}>Make a video with this</Button>}
          {url.data && (
            <a
              href={url.data.url}
              target="_blank"
              rel="noreferrer noopener"
              className="rounded-lg border border-line px-3.5 py-2 text-sm font-medium hover:bg-slate-50"
            >
              Open original
            </a>
          )}
          <Button variant={onUse ? 'secondary' : 'primary'} onClick={onClose} autoFocus>
            Close
          </Button>
        </>
      }
    >
      <div className="mt-4 grid gap-5 md:grid-cols-[1fr_260px]">
        <div className="flex aspect-[4/5] max-h-[65vh] items-center justify-center overflow-hidden rounded-lg bg-slate-900 md:aspect-auto md:h-[60vh]">
          <Thumb asset={a} large />
        </div>
        <div className="space-y-4">
          <dl className="space-y-2 text-sm">
            {rows.map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="break-words">{v}</dd>
              </div>
            ))}
          </dl>
          {stock?.attribution && <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">Credit added to posts: {stock.attribution}</p>}
          {a.sourceUrl && (
            <a href={a.sourceUrl} target="_blank" rel="noreferrer noopener" className="block text-sm text-brand hover:underline">
              View the original source ↗
            </a>
          )}
          {blocked(a) && <Badge tone="red">{a.scanStatus === 'INFECTED' ? 'Blocked: malware found' : 'Safety scan failed'}</Badge>}
        </div>
      </div>
    </Dialog>
  );
}

interface Pending {
  key: number;
  name: string;
  state: 'uploading' | 'done' | 'error';
  error?: string;
}

/** Drop or pick several files; each uploads straight away (signed URL → storage → confirm). */
function UploadZone({ projects, defaultProjectId, onUploaded }: { projects: Project[]; defaultProjectId: string; onUploaded: () => void }) {
  const inputId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [license, setLicense] = useState('');
  const [tags, setTags] = useState('');
  const [over, setOver] = useState(false);
  const [items, setItems] = useState<Pending[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    if (defaultProjectId) setProjectId(defaultProjectId);
    else if (!projectId && projects[0]) setProjectId(projects[0].id);
  }, [defaultProjectId, projects, projectId]);

  const busy = items.some((i) => i.state === 'uploading');
  const update = (key: number, patch: Partial<Pending>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  const add = async (files: File[]) => {
    if (!projectId) return;
    const tagList = tags
      .split(',')
      .map((t) => t.trim().replace(/^#/, ''))
      .filter(Boolean);
    await Promise.all(
      files.map(async (f) => {
        const key = ++seq.current;
        const problem = !UPLOAD_MIME.includes(f.type)
          ? 'Use a photo (PNG, JPEG, WebP), MP4 video, MP3/WAV audio or VTT subtitles'
          : f.size > MAX_BYTES
            ? 'Larger than 500 MB'
            : f.size === 0
              ? 'Empty file'
              : null;
        setItems((xs) => [...xs, { key, name: f.name, state: problem ? 'error' : 'uploading', error: problem ?? undefined }]);
        if (problem) return;
        try {
          await uploadAsset(projectId, f, { license, tags: tagList });
          update(key, { state: 'done' });
          onUploaded();
        } catch (e) {
          update(key, { state: 'error', error: errorText(e) });
        }
      }),
    );
  };

  if (!projects.length)
    return (
      <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">
        Create a project first (Projects, or “New video”), then upload media into it.
      </p>
    );

  return (
    <section className="rounded-xl border border-line bg-white p-4 shadow-sm" aria-label="Upload">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void add([...e.dataTransfer.files]);
        }}
        className={`flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-6 py-8 text-center transition ${over ? 'border-brand bg-brand-soft' : 'border-line bg-slate-50/60'}`}
      >
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-soft text-brand">
          <Icon name="image" className="h-5 w-5" />
        </span>
        <p className="text-sm font-medium">Drop your photos or video clips here</p>
        <p className="text-xs text-muted">PNG, JPEG, WebP or MP4 · up to 500 MB each · several at once · also MP3/WAV audio and VTT captions</p>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          <label htmlFor={inputId} className="cursor-pointer rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
            Choose files
          </label>
          <input
            id={inputId}
            ref={fileRef}
            type="file"
            multiple
            className="sr-only"
            accept={UPLOAD_MIME.join(',')}
            onChange={(e) => {
              void add([...(e.target.files ?? [])]);
              if (fileRef.current) fileRef.current.value = '';
            }}
          />
          <span className="text-xs text-muted">into</span>
          <div className="w-48">
            <select className="input py-1.5" aria-label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-xs font-medium text-muted hover:text-ink">Optional: rights and tags for the next upload</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label>
            <span className="label">Licence / rights</span>
            <input className="input" placeholder="e.g. my own photo, CC BY 4.0" value={license} onChange={(e) => setLicense(e.target.value)} />
          </label>
          <label>
            <span className="label">Tags (comma separated)</span>
            <input className="input" placeholder="e.g. cats, night" value={tags} onChange={(e) => setTags(e.target.value)} />
          </label>
        </div>
      </details>

      {items.length > 0 && (
        <div className="mt-3 space-y-1.5" aria-live="polite">
          {items.map((i) => (
            <div key={i.key} className="flex items-center gap-2 text-sm">
              <span aria-hidden="true" className="w-4 text-center">
                {i.state === 'uploading' ? (
                  <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand border-t-transparent" />
                ) : i.state === 'done' ? (
                  '✓'
                ) : (
                  '⚠'
                )}
              </span>
              <span className="min-w-0 flex-1 truncate">{i.name}</span>
              <span className={`text-xs ${i.state === 'error' ? 'text-rose-700' : i.state === 'done' ? 'text-emerald-700' : 'text-muted'}`}>
                {i.state === 'uploading' ? 'Uploading…' : i.state === 'done' ? 'Added' : i.error}
              </span>
            </div>
          ))}
          {!busy && (
            <button className="text-xs text-muted hover:text-ink" onClick={() => setItems([])}>
              Clear list
            </button>
          )}
        </div>
      )}
    </section>
  );
}
