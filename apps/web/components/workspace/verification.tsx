'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, Empty, Loading, Progress } from '@/components/ui';
import { api, fmtDate, useJob } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import type { Claim, ContentItem, Gate, Report } from './types';

/** Phase 6 — Verification Studio: claim statuses, evidence, human review, gate blockers. */
export function VerificationPanel({ item, reportId, onChange }: { item: ContentItem; reportId: string | null; onChange: () => void }) {
  const toast = useUI((s) => s.toast);
  const [job, setJob] = useState<string | null>(null);
  const progress = useJob(job, () => {
    void report.refetch();
    void gate.refetch();
  });
  const report = useQuery({ queryKey: ['report', reportId], queryFn: () => api.get<Report>(`/research-reports/${reportId}`), enabled: !!reportId });
  const gate = useQuery({ queryKey: ['gate', item.id], queryFn: () => api.get<Gate>(`/content-items/${item.id}/gate`) });

  const refresh = () => {
    void report.refetch();
    void gate.refetch();
    onChange();
  };
  const verify = useMutation({
    mutationFn: () => api.post<{ jobId: string }>(`/research-reports/${reportId}/verify`),
    onSuccess: (r) => setJob(r.jobId),
    onError: (e) => toast('error', errorText(e)),
  });
  const finalize = useMutation({
    mutationFn: () => api.post<{ gate: Gate }>(`/research-reports/${reportId}/finalize`),
    onSuccess: (r) => {
      toast(r.gate.allowed ? 'success' : 'info', r.gate.allowed ? 'Snapshot finalized — ready for script' : 'Finalized, but the gate still has blockers');
      refresh();
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const safety = useMutation({
    mutationFn: (v: boolean) => api.patch(`/content-items/${item.id}`, { safetyChecked: v }),
    onSuccess: refresh,
  });

  if (!reportId) return <Empty title="Nothing to verify yet">Run research first.</Empty>;
  if (report.isLoading || !report.data) return <Loading />;
  const r = report.data;
  const locked = r.status === 'FINALIZED';
  const counts = r.claims.reduce<Record<string, number>>(
    (a, c) => ({ ...a, [c.removed ? 'REMOVED' : c.status]: (a[c.removed ? 'REMOVED' : c.status] ?? 0) + 1 }),
    {},
  );

  return (
    <div className="space-y-6">
      <Card title="Generation gate" actions={gate.data && <Badge tone={gate.data.allowed ? 'green' : 'red'}>{gate.data.allowed ? 'OPEN' : 'BLOCKED'}</Badge>}>
        {gate.data?.blockers.length ? (
          <ul className="space-y-1 text-sm text-rose-700">
            {gate.data.blockers.map((b, i) => (
              <li key={i}>• {b.reason}</li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-emerald-700">All mandatory claims pass. Script generation is allowed.</p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {!locked && (
            <Button variant="secondary" loading={verify.isPending} onClick={() => verify.mutate()}>
              Run automated verification
            </Button>
          )}
          {!locked && (
            <Button loading={finalize.isPending} onClick={() => finalize.mutate()}>
              Finalize snapshot
            </Button>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={item.safetyChecked} onChange={(e) => safety.mutate(e.target.checked)} />I reviewed safety, age-appropriateness,
            originality and rights
          </label>
        </div>
        <div className="mt-3">
          <Progress job={progress} />
        </div>
        <p className="mt-3 text-xs text-muted">
          {Object.entries(counts)
            .map(([k, v]) => `${k.replaceAll('_', ' ').toLowerCase()}: ${v}`)
            .join(' · ')}
        </p>
      </Card>

      {r.claims.length === 0 ? (
        <Empty title="No claims extracted" />
      ) : (
        r.claims.map((c) => <ClaimCard key={c.id} claim={c} locked={locked} onChange={refresh} />)
      )}
    </div>
  );
}

function ClaimCard({ claim: c, locked, onChange }: { claim: Claim; locked: boolean; onChange: () => void }) {
  const toast = useUI((s) => s.toast);
  const [open, setOpen] = useState(c.status === 'NEEDS_HUMAN_REVIEW' || c.status === 'CONTRADICTED');
  const [rationale, setRationale] = useState('');
  const [newText, setNewText] = useState(c.text);

  const review = useMutation({
    mutationFn: (decision: 'APPROVE' | 'REJECT' | 'REMOVE' | 'REWORD') =>
      api.post(`/claims/${c.id}/review`, decision === 'REWORD' ? { decision, rationale, newText } : { decision, rationale }),
    onSuccess: () => {
      setRationale('');
      toast('success', 'Decision recorded');
      onChange();
    },
    onError: (e) => toast('error', errorText(e)),
  });

  return (
    <div className={`rounded-xl border bg-white p-4 ${c.removed ? 'border-dashed opacity-60' : 'border-line'}`}>
      <button className="flex w-full items-start justify-between gap-3 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <div>
          <p className={`text-sm font-medium ${c.removed ? 'line-through' : ''}`}>{c.text}</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Badge>{c.status}</Badge>
            <Badge tone="gray">{c.type}</Badge>
            <Badge>{c.riskLevel}</Badge>
            {c.mandatory && <Badge tone="gray">MANDATORY</Badge>}
            {c.timeSensitive && <Badge tone="amber">TIME SENSITIVE</Badge>}
            {c.removed && <Badge tone="gray">REMOVED</Badge>}
          </div>
        </div>
        <span className="text-muted">{open ? '−' : '+'}</span>
      </button>
      {open && (
        <div className="mt-4 space-y-4 border-t border-line pt-4">
          <div>
            <p className="label">Evidence</p>
            {c.evidence.length === 0 ? (
              <p className="text-sm text-muted">No evidence linked.</p>
            ) : (
              <ul className="space-y-2">
                {c.evidence.map((e) => (
                  <li
                    key={e.id}
                    className={`rounded-lg p-2.5 text-sm ${e.relation === 'SUPPORTS' ? 'bg-emerald-50' : e.relation === 'CONTRADICTS' ? 'bg-rose-50' : 'bg-slate-50'} ${e.excluded ? 'opacity-50' : ''}`}
                  >
                    <Badge tone={e.relation === 'SUPPORTS' ? 'green' : e.relation === 'CONTRADICTS' ? 'red' : 'gray'}>{e.relation}</Badge> {e.summary} —{' '}
                    <a className="text-brand hover:underline" href={e.source.url} target="_blank" rel="noreferrer noopener">
                      {e.source.publisher ?? e.source.title}
                    </a>
                    {e.excluded && <span className="ml-1 text-xs text-amber-700">(excluded: {e.excludeReason})</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <p className="label">Review history</p>
            <ul className="space-y-1 text-xs">
              {c.reviews.map((r) => (
                <li key={r.id}>
                  <Badge tone={r.reviewerType === 'HUMAN' ? 'blue' : 'gray'}>{r.reviewerType}</Badge> {r.decision} → {r.resultingStatus}: {r.rationale}{' '}
                  <span className="text-muted">
                    ({fmtDate(r.createdAt)}, policy {r.policyVersion})
                  </span>
                </li>
              ))}
              {c.reviews.length === 0 && <li className="text-muted">None</li>}
            </ul>
          </div>
          {!locked && !c.removed && (
            <div className="space-y-2">
              <label className="block">
                <span className="label">Rationale (required)</span>
                <input className="input" value={rationale} onChange={(e) => setRationale(e.target.value)} />
              </label>
              <label className="block">
                <span className="label">Reworded claim (for “Reword”)</span>
                <input className="input" value={newText} onChange={(e) => setNewText(e.target.value)} />
              </label>
              <div className="flex flex-wrap gap-2">
                {(['APPROVE', 'REJECT', 'REWORD', 'REMOVE'] as const).map((d) => (
                  <Button
                    key={d}
                    variant={d === 'APPROVE' ? 'primary' : d === 'REJECT' ? 'danger' : 'secondary'}
                    disabled={rationale.trim().length < 3}
                    loading={review.isPending && review.variables === d}
                    onClick={() => review.mutate(d)}
                  >
                    {d[0] + d.slice(1).toLowerCase()}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
