'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StockSearch } from '@/components/stock-search';
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';

interface Asset {
  id: string;
  type: string;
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
}
interface Project {
  id: string;
  name: string;
}

async function sha256Hex(file: File) {
  const buf = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Phase 8 — Media Library: upload (signed URL), tags, provenance, reuse. */
export default function MediaPage() {
  const toast = useUI((s) => s.toast);
  const [type, setType] = useState('');
  const [tag, setTag] = useState('');
  const projects = useQuery({ queryKey: ['projects-all'], queryFn: () => api.get<{ items: Project[] }>('/projects?take=100') });
  const assets = useQuery({
    queryKey: ['assets', type, tag],
    queryFn: () => api.get<Asset[]>(`/assets?${new URLSearchParams({ include: 'scanning', ...(type && { type }), ...(tag && { tag }) })}`),
    // Uploads being scanned for malware turn usable (or are refused) shortly; keep the list fresh meanwhile.
    refetchInterval: (q) => (q.state.data?.some((a) => a.scanStatus === 'PENDING') ? 4000 : false),
  });
  const [form, setForm] = useState<{ projectId: string; file: File | null; license: string; tags: string }>({
    projectId: '',
    file: null,
    license: '',
    tags: '',
  });

  const upload = useMutation({
    mutationFn: async () => {
      const f = form.file!;
      const { assetId, uploadUrl } = await api.post<{ assetId: string; uploadUrl: string }>('/assets/upload-url', {
        projectId: form.projectId,
        mimeType: f.type,
        size: f.size,
        license: form.license || undefined,
        tags: form.tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      const put = await fetch(uploadUrl, { method: 'PUT', body: f, headers: { 'content-type': f.type } });
      if (!put.ok) throw new Error('Upload to storage failed');
      return api.post<Asset>('/assets/confirm', { assetId, checksum: await sha256Hex(f) });
    },
    onSuccess: (a) => {
      toast('success', a.scanStatus === 'PENDING' ? 'Uploaded — checking it for malware before it can be used' : 'Uploaded');
      setForm({ ...form, file: null });
      void assets.refetch();
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/assets/${id}`),
    onSuccess: () => void assets.refetch(),
    onError: (e) => toast('error', errorText(e)),
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Media Library</h1>
      <Card title="Upload">
        <form
          className="grid gap-3 md:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            upload.mutate();
          }}
        >
          <Field label="Project">
            <select className="input" required value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
              <option value="">Select…</option>
              {projects.data?.items.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="File (PNG, JPG, WebP, MP3, WAV, MP4, VTT)">
            <input
              className="input"
              type="file"
              required
              accept="image/png,image/jpeg,image/webp,audio/mpeg,audio/wav,video/mp4,text/vtt"
              onChange={(e) => setForm({ ...form, file: e.target.files?.[0] ?? null })}
            />
          </Field>
          <Field label="License / rights">
            <input
              className="input"
              placeholder="e.g. own work, CC-BY 4.0"
              value={form.license}
              onChange={(e) => setForm({ ...form, license: e.target.value })}
            />
          </Field>
          <Field label="Tags (comma separated)">
            <input className="input" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
          </Field>
          <div className="md:col-span-4">
            <Button type="submit" disabled={!form.file || !form.projectId} loading={upload.isPending}>
              Upload
            </Button>
          </div>
        </form>
      </Card>

      <StockSearch projects={projects.data?.items ?? []} onImported={() => void assets.refetch()} />

      <div className="flex flex-wrap gap-3">
        <select className="input w-auto" value={type} onChange={(e) => setType(e.target.value)} aria-label="Filter by type">
          <option value="">All types</option>
          <option>IMAGE</option>
          <option>AUDIO</option>
          <option>VIDEO</option>
          <option>SUBTITLE</option>
        </select>
        <input className="input w-48" aria-label="Filter by tag" placeholder="Filter by tag" value={tag} onChange={(e) => setTag(e.target.value)} />
      </div>

      {assets.isLoading ? (
        <Loading />
      ) : assets.error ? (
        <ErrorBox error={assets.error} />
      ) : !assets.data?.length ? (
        <Empty title="No media yet">Uploads and generated narration, videos and subtitles appear here.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs text-muted">
              <tr>
                <th className="p-3">Type</th>
                <th>Provenance</th>
                <th>License</th>
                <th>Tags</th>
                <th>Size</th>
                <th>Created</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {assets.data.map((a) => (
                <tr key={a.id} className="border-t border-line">
                  <td className="p-3">
                    <Badge tone="gray">{a.type}</Badge>
                    {a.scanStatus === 'PENDING' && (
                      <span className="mt-1 block">
                        <Badge tone="blue">SCANNING</Badge>
                      </span>
                    )}
                    {(a.scanStatus === 'INFECTED' || a.scanStatus === 'FAILED') && (
                      <span className="mt-1 block" title={a.scanResult ?? undefined}>
                        <Badge tone="red">{a.scanStatus === 'INFECTED' ? 'BLOCKED: MALWARE' : 'SCAN FAILED'}</Badge>
                      </span>
                    )}
                  </td>
                  <td className="max-w-xs truncate" title={a.generation?.stock?.attribution ?? a.prompt ?? ''}>
                    {a.provider ?? '—'}
                    {a.model ? ` / ${a.model}` : ''}
                    {a.generation?.stock && (
                      <span className="block truncate text-xs text-muted">
                        {a.generation.stock.creator ?? 'Unknown creator'}
                        {a.sourceUrl && (
                          <>
                            {' · '}
                            <a href={a.sourceUrl} target="_blank" rel="noreferrer noopener" className="text-brand hover:underline">
                              source
                            </a>
                          </>
                        )}
                        {a.generation.stock.attributionRequired && ' · credit required'}
                      </span>
                    )}
                  </td>
                  <td>{a.license ?? '—'}</td>
                  <td>{a.tags.join(', ') || '—'}</td>
                  <td>{(a.size / 1024).toFixed(0)} KB</td>
                  <td>{fmtDate(a.createdAt)}</td>
                  <td className="pr-3 text-right">
                    <Button variant="ghost" onClick={() => remove.mutate(a.id)}>
                      Delete
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
