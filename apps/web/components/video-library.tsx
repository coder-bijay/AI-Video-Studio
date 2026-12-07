'use client';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { DeleteVideoDialog } from '@/components/delete-video';
import { Badge, Button, ConfirmDialog, Empty, ErrorBox, Loading } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { DURATIONS, contentHref, fmtSeconds, nextAction, stage } from '@/lib/flow';
import { errorText, useUI } from '@/lib/store';

export interface LibraryItem {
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

export const LIBRARY_FILTERS = [
  { label: 'All', status: '' },
  { label: 'Facts to check', status: 'VERIFYING' },
  { label: 'Needs review', status: 'IN_REVIEW' },
  { label: 'Ready to export', status: 'APPROVED' },
  { label: 'Published', status: 'PUBLISHED' },
];

interface ProjectOption {
  id: string;
  name: string;
}

/** Builds the /library query string; an empty value means "no filter". */
export function libraryQuery(f: { projectId?: string; q?: string; status?: string; cursor?: string }): string {
  const p = new URLSearchParams({ take: '24' });
  if (f.projectId) p.set('projectId', f.projectId);
  if (f.q) p.set('q', f.q);
  if (f.status) p.set('status', f.status);
  if (f.cursor) p.set('cursor', f.cursor);
  return p.toString();
}

/**
 * Phase 2 — the video list with search, stage filter, re-create and delete. Used by "My videos"
 * (every project, with a project picker) and by a project page (locked to that project).
 */
export function VideoLibrary({
  lockedProjectId,
  initialProjectId = '',
  initialStatus = '',
  onProjectChange,
}: {
  /** Show only this project's videos and hide the project picker. */
  lockedProjectId?: string;
  initialProjectId?: string;
  initialStatus?: string;
  /** Lets the page keep the chosen project in its URL. */
  onProjectChange?: (projectId: string) => void;
}) {
  const router = useRouter();
  const toast = useUI((s) => s.toast);
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState(initialStatus);
  const [pickedProject, setPickedProject] = useState(initialProjectId);
  const projectId = lockedProjectId ?? pickedProject;
  const [source, setSource] = useState<LibraryItem | null>(null);
  const [form, setForm] = useState<{ prompt: string; targetDurationSec: number | null }>({ prompt: '', targetDurationSec: null });
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);

  useEffect(() => setStatus(initialStatus), [initialStatus]);
  useEffect(() => setPickedProject(initialProjectId), [initialProjectId]);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const projects = useQuery({
    queryKey: ['projects-all'],
    queryFn: () => api.get<{ items: ProjectOption[] }>('/projects?take=100'),
    enabled: !lockedProjectId,
  });

  const list = useInfiniteQuery({
    queryKey: ['library', projectId, debounced, status],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      api.get<{ items: LibraryItem[]; nextCursor: string | null }>(`/library?${libraryQuery({ projectId, q: debounced, status, cursor: pageParam })}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 20_000,
  });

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
  const filtered = !!(debounced || status || (!lockedProjectId && projectId));
  const pickProject = (id: string) => {
    setPickedProject(id);
    onProjectChange?.(id);
  };

  return (
    <div className="space-y-4">
      {/* Search gets the whole width: topics and prompts are long. */}
      <div className="relative">
        <svg
          aria-hidden
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
        >
          <circle cx="8.5" cy="8.5" r="5.5" />
          <path d="m13 13 4.5 4.5" strokeLinecap="round" />
        </svg>
        <input
          type="search"
          className="input w-full !py-3 !pl-12 text-base"
          placeholder={lockedProjectId ? 'Search topic or prompt…' : 'Search topic, prompt or project…'}
          aria-label="Search videos"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {!lockedProjectId && (
          <select className="input max-w-xs" aria-label="Project" value={pickedProject} onChange={(e) => pickProject(e.target.value)}>
            <option value="">All projects</option>
            {projects.data?.items.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <div role="radiogroup" aria-label="Filter by stage" className="flex flex-wrap gap-1.5">
          {LIBRARY_FILTERS.map((f) => (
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
        <Empty title={filtered ? 'No videos match' : 'No videos yet'}>
          {filtered ? 'Try another search or filter.' : 'Start with “New video”: describe a topic and pick a length.'}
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
                    <h3 className="line-clamp-2 font-semibold">{i.title ?? i.topic ?? i.prompt}</h3>
                  </Link>
                  <span className="shrink-0 whitespace-nowrap">
                    <Badge tone={st.tone}>{st.label}</Badge>
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-muted">{i.prompt}</p>
                <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
                  {!lockedProjectId && (
                    <button
                      type="button"
                      title="Show only this project's videos"
                      onClick={() => pickProject(i.project.id)}
                      className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700 hover:bg-slate-200"
                    >
                      {i.project.name}
                    </button>
                  )}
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
                    Edit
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
