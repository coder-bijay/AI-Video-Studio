'use client';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { DeleteVideoDialog } from '@/components/delete-video';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Badge, Button, ConfirmDialog, Empty, ErrorBox, Loading } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { DURATIONS, contentHref, fmtSeconds, nextAction, stage } from '@/lib/flow';
import { errorText, useUI } from '@/lib/store';

interface LibraryItem {
  id: string;
  prompt: string;
  topic: string | null;
  title: string | null;
  contentType: string | null;
  status: string;
  targetDurationSec: number | null;
  createdAt: string;
  updatedAt: string;
  project: { id: string; name: string };
  latestVideo: {
    id: string;
    revision: number;
    renderStatus: string;
    durationSec: number | null;
    approved: boolean;
    published: { platform: string; url: string | null }[];
  } | null;
}

const FILTERS = [
  { label: 'All', status: '' },
  { label: 'Facts to check', status: 'VERIFYING' },
  { label: 'Needs review', status: 'IN_REVIEW' },
  { label: 'Ready to export', status: 'APPROVED' },
  { label: 'Published', status: 'PUBLISHED' },
];

/** Phase 2 — every video idea in one place: find it, open it, or re-create it with changes. */
export default function LibraryPage() {
  const router = useRouter();
  const toast = useUI((s) => s.toast);
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState('');
  const [source, setSource] = useState<LibraryItem | null>(null);
  const [form, setForm] = useState<{ prompt: string; targetDurationSec: number | null }>({ prompt: '', targetDurationSec: null });

  // Links from the home page (e.g. /library?status=IN_REVIEW) open with that filter on.
  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get('status');
    if (initial && FILTERS.some((f) => f.status === initial)) setStatus(initial);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const list = useInfiniteQuery({
    queryKey: ['library', debounced, status],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api.get<{ items: LibraryItem[]; nextCursor: string | null }>(
        `/library?${new URLSearchParams({ take: '24', ...(debounced && { q: debounced }), ...(status && { status }), ...(pageParam && { cursor: pageParam }) })}`,
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 20_000,
  });

  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
  const recreate = useMutation({
    mutationFn: () =>
      api.post<{ item: { id: string }; jobId: string }>(`/content-items/${source!.id}/recreate`, {
        prompt: form.prompt.trim(),
        targetDurationSec: form.targetDurationSec,
      }),
    onSuccess: (r) => {
      toast('success', 'New version started — it goes through every step again');
      router.push(`/content/${r.item.id}?job=${r.jobId}`);
    },
    onError: (e) => toast('error', errorText(e)),
  });

  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">My videos</h1>
          <p className="text-sm text-muted">Every video you have made: open one to edit or regenerate it, or re-create it as a new version.</p>
        </div>
        <Link href="/create" className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
          + New video
        </Link>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          className="input max-w-xs"
          placeholder="Search topic, prompt or project…"
          aria-label="Search videos"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div role="radiogroup" aria-label="Filter" className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.label}
              role="radio"
              aria-checked={status === f.status}
              onClick={() => setStatus(f.status)}
              className={`rounded-full px-3 py-1 text-sm ${status === f.status ? 'bg-brand text-white' : 'bg-white ring-1 ring-line hover:bg-slate-50'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {list.isLoading ? (
        <Loading />
      ) : list.error ? (
        <ErrorBox error={list.error} />
      ) : items.length === 0 ? (
        <Empty title={debounced || status ? 'No videos match' : 'No videos yet'}>
          {debounced || status ? 'Try another search or filter.' : 'Start with “New video”: describe a topic and pick a length.'}
        </Empty>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((i) => {
            const st = stage(i.status);
            const v = i.latestVideo;
            return (
              <li key={i.id} className="flex flex-col rounded-xl border border-line bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/content/${i.id}`} className="min-w-0 hover:underline">
                    <h2 className="line-clamp-2 font-semibold">{i.title ?? i.topic ?? i.prompt}</h2>
                  </Link>
                  <span className="shrink-0 whitespace-nowrap">
                    <Badge tone={st.tone}>{st.label}</Badge>
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-muted">{i.prompt}</p>
                <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
                  <Badge tone="gray">{i.project.name}</Badge>
                  {i.contentType && <Badge tone="gray">{i.contentType}</Badge>}
                  <Badge tone="gray">
                    {v?.durationSec ? fmtSeconds(v.durationSec) : i.targetDurationSec ? `${i.targetDurationSec}s target` : 'default length'}
                  </Badge>
                  {v && <Badge tone={v.approved ? 'green' : 'gray'}>{`rev ${v.revision}${v.approved ? ' ✓ approved' : ''}`}</Badge>}
                  {v?.published.map((p) =>
                    p.url ? (
                      <a
                        key={p.platform}
                        href={p.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700 ring-1 ring-emerald-200"
                      >
                        {p.platform.toLowerCase()} ↗
                      </a>
                    ) : (
                      <Badge key={p.platform} tone="green">
                        {p.platform.toLowerCase()}
                      </Badge>
                    ),
                  )}
                </div>
                <p className="mt-3 text-xs text-muted">Updated {fmtDate(i.updatedAt)}</p>
                <div className="mt-auto flex flex-wrap gap-2 pt-4">
                  <Link href={contentHref(i.id, i.status)} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700">
                    {nextAction(i.status).cta} →
                  </Link>
                  <Link href={`/content/${i.id}`} className="rounded-lg border border-line px-3 py-1.5 text-sm font-medium hover:bg-slate-50">
                    Open
                  </Link>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setSource(i);
                      setForm({ prompt: i.prompt, targetDurationSec: i.targetDurationSec });
                    }}
                  >
                    ↻ Re-create
                  </Button>
                  <Button
                    variant="ghost"
                    className="ml-auto text-rose-700 hover:bg-rose-50"
                    onClick={() => setDeleting({ id: i.id, title: i.title ?? i.topic ?? i.prompt })}
                  >
                    Delete
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {list.hasNextPage && (
        <Button variant="secondary" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          Load more
        </Button>
      )}

      <ConfirmDialog
        open={!!source}
        title="Re-create this video"
        confirmLabel="Start new version"
        loading={recreate.isPending}
        onClose={() => setSource(null)}
        onConfirm={() => {
          if (form.prompt.trim().length < 3) return toast('error', 'Describe the video in a few words');
          recreate.mutate();
        }}
      >
        <div className="space-y-3 text-ink">
          <p className="text-muted">
            A new idea in “{source?.project.name}” with the same photos/videos and voice. It goes through fact-checking, script and review again; the original
            stays as it is.
          </p>
          <label className="block">
            <span className="label">What should it be about?</span>
            <textarea className="input min-h-20" value={form.prompt} onChange={(e) => setForm({ ...form, prompt: e.target.value })} />
          </label>
          <div>
            <span className="label">Length</span>
            <div className="flex flex-wrap gap-1.5">
              {DURATIONS.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={form.targetDurationSec === d}
                  onClick={() => setForm({ ...form, targetDurationSec: d })}
                  className={`rounded-full px-3 py-1 text-sm ${form.targetDurationSec === d ? 'bg-brand text-white' : 'bg-slate-100 hover:bg-slate-200'}`}
                >
                  {d}s
                </button>
              ))}
            </div>
          </div>
        </div>
      </ConfirmDialog>
      {deleting && <DeleteVideoDialog open onClose={() => setDeleting(null)} video={deleting} />}
    </div>
  );
}
