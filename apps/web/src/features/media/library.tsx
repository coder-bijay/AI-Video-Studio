'use client';

import { ApiError } from '@uvs/api-client';
import { useEffect, useId, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { formatDate } from '@/lib/labels';
import {
  type Asset,
  type AssetFilters,
  type AssetKind,
  UPLOAD_ACCEPT,
  useAsset,
  useAssets,
  useDeleteAsset,
  useUpdateAsset,
  useUpload,
} from './api';

const input =
  'w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';
const KIND_LABEL: Record<AssetKind, string> = {
  IMAGE: 'Image',
  AUDIO: 'Audio',
  VIDEO: 'Video',
  SUBTITLE: 'Subtitles',
};
const errText = (e: unknown, fallback: string) =>
  e instanceof ApiError || e instanceof Error ? e.message : fallback;
const size = (b: number) =>
  b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${String(Math.ceil(b / 1024))} KB`;
const parseTags = (s: string) =>
  s
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

/** Inline preview by kind. The URL is signed and short-lived. */
export function AssetPreview({ asset, large = false }: { asset: Asset; large?: boolean }) {
  if (!asset.previewUrl)
    return <div className="aspect-[9/16] rounded bg-zinc-100 dark:bg-zinc-800" aria-hidden />;
  if (asset.kind === 'IMAGE')
    return (
      <img
        src={asset.previewUrl}
        alt={asset.title}
        className={
          large
            ? 'mx-auto max-h-96 w-auto max-w-full rounded object-contain'
            : 'aspect-[9/16] w-full rounded object-cover'
        }
      />
    );
  if (asset.kind === 'VIDEO')
    return (
      <video src={asset.previewUrl} controls className="w-full rounded" aria-label={asset.title} />
    );
  if (asset.kind === 'AUDIO')
    return (
      <audio
        src={asset.previewUrl}
        controls
        preload="none"
        className="w-full"
        aria-label={asset.title}
      />
    );
  return (
    <a
      href={asset.previewUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="text-sm text-indigo-700 hover:underline dark:text-indigo-300"
    >
      Open subtitles (WebVTT)
    </a>
  );
}

export function Provenance({ asset }: { asset: Asset }) {
  const p = asset.provenance;
  const rows: [string, string | null][] = [
    ['Origin', asset.origin === 'UPLOADED' ? 'Uploaded' : 'Generated'],
    ['Provider', p.provider ? `${p.provider}${p.model ? ` / ${p.model}` : ''}` : null],
    ['Voice', p.voiceId],
    ['Prompt', p.prompt],
    ['Licence', p.license],
    ['Attribution', p.attribution],
    ['Created', formatDate(asset.createdAt)],
    ['Checksum', asset.checksum ? `${asset.checksum.slice(0, 16)}…` : null],
  ];
  return (
    <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1 text-xs">
      {rows
        .filter((r): r is [string, string] => !!r[1])
        .map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-zinc-500">{k}</dt>
            <dd className="break-words">{v}</dd>
          </div>
        ))}
      {p.sourceUrl ? (
        <div className="contents">
          <dt className="text-zinc-500">Source</dt>
          <dd>
            <a
              href={p.sourceUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="break-all text-indigo-700 hover:underline dark:text-indigo-300"
            >
              {p.sourceUrl}
            </a>
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

export function UploadForm({
  projectId,
  contentItemId,
  onDone,
}: {
  projectId?: string;
  contentItemId?: string;
  onDone?: (a: Asset) => void;
}) {
  const id = useId();
  const upload = useUpload();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [tags, setTags] = useState('');
  const [license, setLicense] = useState('');
  const [attribution, setAttribution] = useState('');
  const [rights, setRights] = useState(false);
  return (
    <form
      className="grid gap-3 rounded-xl border border-zinc-200 p-4 md:grid-cols-2 dark:border-zinc-800"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        if (!file) return;
        upload.mutate(
          {
            file,
            title,
            tags: parseTags(tags),
            license,
            attribution,
            ...(projectId ? { projectId } : {}),
            ...(contentItemId ? { contentItemId } : {}),
          },
          {
            onSuccess: (a) => {
              setFile(null);
              setTitle('');
              setTags('');
              setRights(false);
              form.reset();
              onDone?.(a);
            },
          },
        );
      }}
    >
      <label className="text-xs text-zinc-500 md:col-span-2" htmlFor={`${id}-file`}>
        File (PNG, JPEG, WebP, MP3, WAV or MP4)
        <input
          id={`${id}-file`}
          type="file"
          accept={UPLOAD_ACCEPT}
          required
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
          }}
          className={`mt-1 ${input}`}
        />
      </label>
      <label className="text-xs text-zinc-500">
        Title
        <input
          value={title}
          maxLength={150}
          onChange={(e) => {
            setTitle(e.target.value);
          }}
          className={`mt-1 ${input}`}
        />
      </label>
      <label className="text-xs text-zinc-500">
        Tags (comma-separated)
        <input
          value={tags}
          onChange={(e) => {
            setTags(e.target.value);
          }}
          className={`mt-1 ${input}`}
        />
      </label>
      <label className="text-xs text-zinc-500">
        Licence or rights
        <input
          value={license}
          required
          minLength={2}
          maxLength={300}
          placeholder="e.g. My own photo, CC BY 4.0"
          onChange={(e) => {
            setLicense(e.target.value);
          }}
          className={`mt-1 ${input}`}
        />
      </label>
      <label className="text-xs text-zinc-500">
        Attribution (optional)
        <input
          value={attribution}
          maxLength={300}
          onChange={(e) => {
            setAttribution(e.target.value);
          }}
          className={`mt-1 ${input}`}
        />
      </label>
      <label className="flex items-start gap-2 text-sm md:col-span-2">
        <input
          type="checkbox"
          checked={rights}
          onChange={(e) => {
            setRights(e.target.checked);
          }}
          className="mt-1"
        />
        I have the right to use this file in videos I publish.
      </label>
      <div className="flex items-center gap-3 md:col-span-2">
        <Button type="submit" disabled={!file || !rights || upload.isPending}>
          {upload.isPending ? 'Uploading…' : 'Upload'}
        </Button>
        {upload.isError ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {errText(upload.error, 'The upload failed.')}
          </p>
        ) : null}
      </div>
    </form>
  );
}

function AssetDetailPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useAsset(id);
  const update = useUpdateAsset(id);
  const remove = useDeleteAsset();
  const [tags, setTags] = useState('');
  useEffect(() => {
    if (q.data) setTags(q.data.tags.join(', '));
  }, [q.data]);
  if (q.isPending) return <LoadingState />;
  if (q.isError) return <ErrorState message="Could not load this asset." />;
  const a = q.data;
  return (
    <section
      aria-labelledby="asset-detail"
      className="space-y-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
    >
      <div className="flex items-start justify-between gap-2">
        <h2 id="asset-detail" className="font-semibold">
          {a.title}
        </h2>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      <AssetPreview asset={a} large />
      <Provenance asset={a} />
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          update.mutate({ tags: parseTags(tags) });
        }}
      >
        <label className="grow text-xs text-zinc-500">
          Tags
          <input
            value={tags}
            onChange={(e) => {
              setTags(e.target.value);
            }}
            className={`mt-1 ${input}`}
          />
        </label>
        <Button type="submit" variant="secondary" disabled={update.isPending}>
          Save tags
        </Button>
      </form>
      <p className="text-xs text-zinc-500">
        {a.usedBy.length
          ? `Used in ${String(a.usedBy.length)} scene(s).`
          : 'Not used in any scene.'}
      </p>
      <div className="flex flex-wrap gap-2">
        {a.downloadUrl ? (
          <a
            href={a.downloadUrl}
            className="text-sm text-indigo-700 hover:underline dark:text-indigo-300"
          >
            Download original
          </a>
        ) : null}
        <Button
          variant="danger"
          disabled={remove.isPending || a.usedBy.length > 0}
          onClick={() => {
            if (window.confirm(`Delete “${a.title}”? This cannot be undone.`))
              remove.mutate(a.id, { onSuccess: onClose });
          }}
        >
          Delete
        </Button>
      </div>
      {remove.isError || update.isError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {errText(remove.error ?? update.error, 'Could not save.')}
        </p>
      ) : null}
    </section>
  );
}

function Filters({
  value,
  onChange,
}: {
  value: AssetFilters;
  onChange: (f: AssetFilters) => void;
}) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-xs text-zinc-500">
        Type
        <select
          value={value.kind ?? ''}
          onChange={(e) => {
            onChange({
              ...value,
              kind: (e.target.value || undefined) as AssetKind | undefined,
              page: 1,
            });
          }}
          className={`mt-1 ${input}`}
        >
          <option value="">All</option>
          {Object.entries(KIND_LABEL).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className="text-xs text-zinc-500">
        Source
        <select
          value={value.origin ?? ''}
          onChange={(e) => {
            onChange({
              ...value,
              origin: (e.target.value || undefined) as AssetFilters['origin'],
              page: 1,
            });
          }}
          className={`mt-1 ${input}`}
        >
          <option value="">All</option>
          <option value="GENERATED">Generated</option>
          <option value="UPLOADED">Uploaded</option>
        </select>
      </label>
      <label className="text-xs text-zinc-500">
        Search titles
        <input
          type="search"
          value={value.q ?? ''}
          onChange={(e) => {
            onChange({ ...value, q: e.target.value || undefined, page: 1 });
          }}
          className={`mt-1 ${input}`}
        />
      </label>
      <label className="text-xs text-zinc-500">
        Tag
        <input
          value={value.tag ?? ''}
          onChange={(e) => {
            onChange({ ...value, tag: e.target.value || undefined, page: 1 });
          }}
          className={`mt-1 w-32 ${input}`}
        />
      </label>
    </div>
  );
}

function Grid({
  assets,
  onOpen,
  actionLabel,
}: {
  assets: Asset[];
  onOpen: (a: Asset) => void;
  actionLabel: string;
}) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-label="Assets">
      {assets.map((a) => (
        <li
          key={a.id}
          className="flex flex-col gap-2 rounded-xl border border-zinc-200 p-2 dark:border-zinc-800"
        >
          {a.kind === 'IMAGE' ? (
            // The picture itself picks too (QA: clicking it did nothing); keyboard users have the
            // button below, so this one stays out of the tab order.
            <button
              type="button"
              tabIndex={-1}
              className="block cursor-pointer rounded-lg hover:opacity-90"
              title={`${actionLabel}: ${a.title}`}
              aria-label={`${actionLabel}: ${a.title}`}
              onClick={() => {
                onOpen(a);
              }}
            >
              <AssetPreview asset={a} />
            </button>
          ) : (
            <AssetPreview asset={a} />
          )}
          <p className="truncate text-sm font-medium" title={a.title}>
            {a.title}
          </p>
          <div className="flex flex-wrap gap-1 text-xs">
            <Badge>{KIND_LABEL[a.kind]}</Badge>
            <Badge tone={a.origin === 'UPLOADED' ? 'indigo' : 'neutral'}>
              {a.origin === 'UPLOADED' ? 'Uploaded' : (a.provenance.provider ?? 'Generated')}
            </Badge>
            <span className="text-zinc-500">
              {size(a.sizeBytes)}
              {a.durationSec ? ` · ${a.durationSec.toFixed(1)} s` : ''}
            </span>
          </div>
          <Button
            variant="secondary"
            className="mt-auto"
            onClick={() => {
              onOpen(a);
            }}
            aria-label={`${actionLabel}: ${a.title}`}
          >
            {actionLabel}
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function MediaLibrary() {
  const [filters, setFilters] = useState<AssetFilters>({ page: 1 });
  const [open, setOpen] = useState<string | null>(null);
  const [showUpload, setShowUpload] = useState(false);
  const q = useAssets(filters);
  const page = filters.page ?? 1;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Filters value={filters} onChange={setFilters} />
        <Button
          onClick={() => {
            setShowUpload((s) => !s);
          }}
          aria-expanded={showUpload}
        >
          {showUpload ? 'Hide upload' : 'Upload media'}
        </Button>
      </div>
      {showUpload ? (
        <UploadForm
          onDone={(a) => {
            setShowUpload(false);
            setOpen(a.id);
          }}
        />
      ) : null}
      {open ? (
        <AssetDetailPanel
          id={open}
          onClose={() => {
            setOpen(null);
          }}
        />
      ) : null}
      {q.isPending ? (
        <LoadingState label="Loading media" />
      ) : q.isError ? (
        <ErrorState message="Could not load media." onRetry={() => void q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <EmptyState
          icon="image"
          title="No media yet"
          description="Upload images, audio or clips, or generate narration and visuals from a script."
        />
      ) : (
        <>
          <Grid
            assets={q.data.items}
            onOpen={(a) => {
              setOpen(a.id);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            actionLabel="Details"
          />
          <nav className="flex items-center gap-3 text-sm" aria-label="Pages">
            <Button
              variant="secondary"
              disabled={page <= 1}
              onClick={() => {
                setFilters({ ...filters, page: page - 1 });
              }}
            >
              Previous
            </Button>
            <span className="text-zinc-500">
              Page {page} of {Math.max(1, Math.ceil(q.data.total / q.data.pageSize))}
            </span>
            <Button
              variant="secondary"
              disabled={page * q.data.pageSize >= q.data.total}
              onClick={() => {
                setFilters({ ...filters, page: page + 1 });
              }}
            >
              Next
            </Button>
          </nav>
        </>
      )}
    </div>
  );
}

/** Pick an existing asset of the given kinds (reuse, P08-FE-02). */
export function AssetPicker({
  kinds,
  onPick,
  onCancel,
  projectId,
}: {
  kinds: AssetKind[];
  onPick: (a: Asset) => void;
  onCancel: () => void;
  projectId?: string;
}) {
  const [filters, setFilters] = useState<AssetFilters>({ kind: kinds[0], page: 1 });
  const [upload, setUpload] = useState(false);
  const q = useAssets(filters);
  return (
    <div
      role="dialog"
      aria-label="Choose media"
      className="space-y-3 rounded-lg border border-indigo-300 bg-white p-3 dark:border-indigo-800 dark:bg-zinc-950"
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label className="text-xs text-zinc-500">
          Search
          <input
            type="search"
            value={filters.q ?? ''}
            onChange={(e) => {
              setFilters({ ...filters, q: e.target.value || undefined, page: 1 });
            }}
            className={`mt-1 ${input}`}
          />
        </label>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              setUpload((u) => !u);
            }}
          >
            {upload ? 'Back to library' : 'Upload new'}
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </div>
      {upload ? (
        <UploadForm {...(projectId ? { projectId } : {})} onDone={onPick} />
      ) : q.isPending ? (
        <LoadingState />
      ) : q.isError ? (
        <ErrorState message="Could not load media." />
      ) : q.data.items.length === 0 ? (
        <p className="text-sm text-zinc-500">Nothing here yet. Upload a file instead.</p>
      ) : (
        <Grid
          assets={q.data.items.filter((a) => kinds.includes(a.kind))}
          onOpen={onPick}
          actionLabel="Use this"
        />
      )}
    </div>
  );
}
