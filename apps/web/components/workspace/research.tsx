'use client';
import { SourceType } from '@avs/shared-types';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, Empty, Field, Loading } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import type { Report, Source } from './types';

interface AuditEvent {
  id: string;
  action: string;
  detail: Record<string, unknown>;
  createdAt: string;
}

/** Phase 5 — Research Studio: plan, sources, provenance, exclusion with audit trail. */
export function ResearchPanel({ reportId, onChange }: { reportId: string | null; onChange: () => void }) {
  const toast = useUI((s) => s.toast);
  const report = useQuery({
    queryKey: ['report', reportId],
    queryFn: () => api.get<Report>(`/research-reports/${reportId}`),
    enabled: !!reportId,
    refetchInterval: 5000,
  });
  const auditQ = useQuery({ queryKey: ['audit', reportId], queryFn: () => api.get<AuditEvent[]>(`/research-reports/${reportId}/audit`), enabled: !!reportId });
  const [form, setForm] = useState({ claimId: '', url: '', title: '', publisher: '', publishedAt: '', type: 'INSTITUTION', relation: 'SUPPORTS', summary: '' });

  const refresh = () => {
    void report.refetch();
    void auditQ.refetch();
    onChange();
  };
  const add = useMutation({
    mutationFn: () => api.post(`/research-reports/${reportId}/evidence`, { ...form, publishedAt: form.publishedAt || undefined }),
    onSuccess: () => {
      toast('success', 'Evidence added — run verification to update statuses');
      setForm({ ...form, url: '', title: '', summary: '' });
      refresh();
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const exclude = useMutation({
    mutationFn: (v: { sourceId: string; excluded: boolean }) => {
      const reason = v.excluded ? window.prompt('Why exclude this source?') : 'Restored';
      if (!reason || reason.length < 3) throw new Error('A reason (3+ characters) is required');
      return api.post(`/research-reports/${reportId}/sources/${v.sourceId}/exclude`, { reason, excluded: v.excluded });
    },
    onSuccess: refresh,
    onError: (e) => toast('error', errorText(e)),
  });

  if (!reportId) return <Empty title="No research yet">Run research from the Chat tab.</Empty>;
  if (report.isLoading || !report.data) return <Loading />;
  const r = report.data;
  const locked = r.status === 'FINALIZED';

  // Unique sources across claims, with whether any evidence for them is excluded.
  const sources = new Map<string, Source & { excluded: boolean; claims: number }>();
  for (const c of r.claims)
    for (const e of c.evidence) {
      const s = sources.get(e.source.id) ?? { ...e.source, excluded: e.excluded, claims: 0 };
      s.claims++;
      sources.set(e.source.id, s);
    }

  return (
    <div className="space-y-6">
      <Card title="Research report" actions={<Badge>{r.status}</Badge>}>
        {r.status === 'FAILED' && (
          <div role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">
            <p className="font-medium">Research did not finish.</p>
            {r.error && <p className="mt-1">{r.error}</p>}
            <p className="mt-1">Fix the cause if one is given, then use “Run research again” in the Chat tab.</p>
          </div>
        )}
        <p className="label">Research plan</p>
        {r.researchPlan.length ? (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {r.researchPlan.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No search queries (fictional content or still planning).</p>
        )}
        {r.snapshotId && (
          <p className="mt-3 text-xs text-muted">
            Snapshot {r.snapshotId} · policy {r.policyVersion} · {fmtDate(r.completedAt)}
          </p>
        )}
      </Card>

      <Card title={`Sources (${sources.size})`}>
        {sources.size === 0 ? (
          <Empty title="No sources yet">The system never invents sources. Add credible sources below, or configure a search provider.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {[...sources.values()].map((s) => (
              <li key={s.id} className={`flex flex-wrap items-start justify-between gap-3 py-3 ${s.excluded ? 'opacity-50' : ''}`}>
                <div className="min-w-0 text-sm">
                  <a href={s.url} target="_blank" rel="noreferrer noopener" className="font-medium text-brand hover:underline">
                    {s.title}
                  </a>
                  <p className="text-xs text-muted">
                    {s.publisher ?? 'Unknown publisher'} · published {s.publishedAt ? new Date(s.publishedAt).toLocaleDateString() : 'n/a'} · retrieved{' '}
                    {fmtDate(s.retrievedAt)}
                  </p>
                  <div className="mt-1 flex gap-1.5">
                    <Badge tone="gray">{s.type}</Badge>
                    {!s.accessible && <Badge tone="red">INACCESSIBLE</Badge>}
                    {s.excluded && <Badge tone="amber">EXCLUDED</Badge>}
                    <Badge tone="gray">{`${s.claims} claim link(s)`}</Badge>
                  </div>
                </div>
                {!locked && (
                  <Button
                    variant="secondary"
                    loading={exclude.isPending && exclude.variables?.sourceId === s.id}
                    onClick={() => exclude.mutate({ sourceId: s.id, excluded: !s.excluded })}
                  >
                    {s.excluded ? 'Restore' : 'Exclude'}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {!locked && (
        <Card title="Add a source as evidence">
          <form
            className="grid gap-3 md:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate();
            }}
          >
            <Field label="Claim">
              <select className="input" required value={form.claimId} onChange={(e) => setForm({ ...form, claimId: e.target.value })}>
                <option value="">Select a claim…</option>
                {r.claims
                  .filter((c) => c.type !== 'CREATIVE' && !c.removed)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.text}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="URL">
              <input className="input" type="url" required value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
            </Field>
            <Field label="Title">
              <input className="input" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </Field>
            <Field label="Publisher">
              <input className="input" required value={form.publisher} onChange={(e) => setForm({ ...form, publisher: e.target.value })} />
            </Field>
            <Field label="Published">
              <input className="input" type="date" value={form.publishedAt} onChange={(e) => setForm({ ...form, publishedAt: e.target.value })} />
            </Field>
            <Field label="Source type">
              <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                {Object.values(SourceType).map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </Field>
            <Field label="Relation">
              <select className="input" value={form.relation} onChange={(e) => setForm({ ...form, relation: e.target.value })}>
                <option>SUPPORTS</option>
                <option>CONTRADICTS</option>
                <option>CONTEXT</option>
              </select>
            </Field>
            <Field label="Evidence summary (your own words)">
              <input className="input" required value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} />
            </Field>
            <div className="md:col-span-2">
              <Button type="submit" loading={add.isPending}>
                Add evidence
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card title="Audit trail">
        {!auditQ.data?.length ? (
          <p className="text-sm text-muted">No human actions yet.</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {auditQ.data.map((a) => (
              <li key={a.id}>
                <span className="text-muted">{fmtDate(a.createdAt)}</span> — {a.action.replaceAll('_', ' ')}{' '}
                {a.detail.reason ? `(“${String(a.detail.reason)}”)` : ''}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
