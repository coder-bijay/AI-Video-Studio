'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading, Progress } from '@/components/ui';
import { api, useJob } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';

export interface StockResult {
  id: string;
  title: string;
  thumbnailUrl: string | null;
  landingUrl: string | null;
  creator: string | null;
  license: string;
  licenseVersion: string | null;
  attribution: string;
  attributionRequired: boolean;
  source: string | null;
  width: number | null;
  height: number | null;
}
interface SearchResponse {
  provider: string;
  results: StockResult[];
  page: number;
  pageCount: number;
  total: number;
}

const LICENSE_LABEL: Record<string, string> = { cc0: 'CC0', pdm: 'Public domain', by: 'CC BY', 'by-sa': 'CC BY-SA' };

/**
 * Phase 8 — find free, openly licensed images (Openverse) and add them to a project's library.
 * Only licences that allow commercial use and changes are shown. CC BY / BY-SA images need a
 * credit, which is added to the publish description automatically.
 */
export function StockSearch({ projects, onImported }: { projects: { id: string; name: string }[]; onImported: () => void }) {
  const toast = useUI((s) => s.toast);
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [orientation, setOrientation] = useState('');
  // Public domain (CC0 / PDM, curated sources) is the safe default: no credit, nothing to claim.
  const [publicDomain, setPublicDomain] = useState(true);
  const [projectId, setProjectId] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const [importingId, setImportingId] = useState<string | null>(null);

  const search = useQuery({
    queryKey: ['stock', query, page, orientation, publicDomain],
    queryFn: () =>
      api.get<SearchResponse>(
        `/stock-images?${new URLSearchParams({ q: query, page: String(page), publicDomain: publicDomain ? '1' : '0', ...(orientation && { orientation }) })}`,
      ),
    enabled: query.length >= 2,
    staleTime: 5 * 60_000,
    retry: false,
  });

  const job = useJob(jobId, (s) => {
    if (s.status === 'COMPLETED') {
      toast('success', s.message ?? 'Added to your library');
      onImported();
    } else toast('error', s.error ?? 'Import failed');
    setImportingId(null);
  });

  const importImage = useMutation({
    mutationFn: (externalId: string) => api.post<{ jobId: string }>('/stock-images/import', { projectId, externalId, publicDomainOnly: publicDomain }),
    onMutate: (externalId) => setImportingId(externalId),
    onSuccess: (r) => setJobId(r.jobId),
    onError: (e) => {
      setImportingId(null);
      toast('error', errorText(e));
    },
  });

  const busy = importingId !== null;
  return (
    <Card title="Free stock images" actions={<span className="text-xs text-muted">Openverse · public domain by default</span>}>
      <form
        className="grid gap-3 md:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQuery(draft.trim());
        }}
      >
        <Field label="Search">
          <input
            className="input"
            placeholder="e.g. volcano, turtle, city at night"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            minLength={2}
            required
          />
        </Field>
        <Field label="Shape">
          <select className="input" value={orientation} onChange={(e) => setOrientation(e.target.value)}>
            <option value="">Any</option>
            <option value="tall">Tall (fits 9:16)</option>
            <option value="wide">Wide</option>
            <option value="square">Square</option>
          </select>
        </Field>
        <Field label="Add to project">
          <select className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">Select…</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <label className="flex items-center gap-2 text-sm md:col-span-4">
          <input
            type="checkbox"
            checked={publicDomain}
            onChange={(e) => {
              setPublicDomain(e.target.checked);
              setPage(1);
            }}
          />
          <span>
            <b>Public domain only</b> (recommended): no copyright, no credit needed, nothing YouTube, Instagram or TikTok can claim. Untick to also see CC BY / BY-SA
            photos, which must be credited.
          </span>
        </label>
        <div className="flex items-end">
          <Button type="submit" loading={search.isFetching}>
            Search
          </Button>
        </div>
      </form>

      {jobId && busy && (
        <div className="mt-4">
          <Progress job={job} />
        </div>
      )}

      <div className="mt-4">
        {!query ? (
          <p className="text-sm text-muted">
            Search free photos. With “Public domain only”, results are CC0 or Public Domain Mark works from curated collections (museums, Wikimedia Commons,
            iNaturalist, StockSnap…), never self-labelled uploads. Each image keeps its source link; CC BY / BY-SA images are credited in the publish description.
          </p>
        ) : search.isLoading ? (
          <Loading />
        ) : search.error ? (
          <ErrorBox error={search.error} />
        ) : !search.data?.results.length ? (
          <Empty title="No images found">
            Try other words{publicDomain ? ', or untick “Public domain only” to include photos that need a credit' : ''}. Only images that allow commercial use and changes
            are shown.
          </Empty>
        ) : (
          <>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {search.data.results.map((r) => (
                <li key={r.id} className="overflow-hidden rounded-lg border border-line bg-white">
                  {r.thumbnailUrl ? (
                    <img
                      src={r.thumbnailUrl}
                      alt={r.title}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      className="aspect-square w-full bg-slate-100 object-cover"
                    />
                  ) : (
                    <div className="aspect-square w-full bg-slate-100" />
                  )}
                  <div className="space-y-1 p-2 text-xs">
                    <p className="truncate font-medium" title={r.title}>
                      {r.title}
                    </p>
                    <p className="truncate text-muted" title={r.attribution}>
                      {r.creator ?? 'Unknown creator'}
                      {r.source ? ` · ${r.source}` : ''}
                    </p>
                    <div className="flex items-center justify-between gap-1">
                      <Badge
                        tone={r.attributionRequired ? 'amber' : 'green'}
                      >{`${LICENSE_LABEL[r.license] ?? r.license}${r.licenseVersion && r.license !== 'pdm' ? ` ${r.licenseVersion}` : ''}`}</Badge>
                      {r.landingUrl && (
                        <a href={r.landingUrl} target="_blank" rel="noreferrer noopener" className="text-brand hover:underline">
                          Source
                        </a>
                      )}
                    </div>
                    <Button
                      variant="secondary"
                      className="w-full"
                      disabled={!projectId || (busy && importingId !== r.id)}
                      loading={importingId === r.id}
                      title={projectId ? 'Add to the selected project' : 'Choose a project first'}
                      onClick={() => importImage.mutate(r.id)}
                    >
                      Add to library
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex items-center justify-between text-xs text-muted">
              <span>
                Page {search.data.page} of {Math.min(search.data.pageCount, 20)} · {search.data.total.toLocaleString()} results
              </span>
              <div className="flex gap-2">
                <Button variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Previous
                </Button>
                <Button variant="ghost" disabled={page >= Math.min(search.data.pageCount, 20)} onClick={() => setPage(page + 1)}>
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
