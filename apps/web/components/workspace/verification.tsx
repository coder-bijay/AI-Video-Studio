'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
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
      toast(r.gate.allowed ? 'success' : 'info', r.gate.allowed ? 'Facts locked. Ready for the script.' : 'Facts locked, but some items are still open (see Details).');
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
  const active = r.claims.filter((c) => !c.removed && c.mandatory);
  const activeFacts = active.length;
  const okFacts = active.filter((c) => c.status === 'VERIFIED' || c.status === 'NOT_APPLICABLE').length;
  const pendingFacts = activeFacts - okFacts;

  return (
    <div className="space-y-6">
      <Card title="Before the script can be written" actions={gate.data && <Badge tone={gate.data.allowed ? 'green' : 'amber'}>{gate.data.allowed ? 'OPEN' : 'BLOCKED'}</Badge>}>
        <p className="text-sm text-muted">
          Every fact in a factual video needs a real source. Nothing is made up: if no source backs a fact, approve it yourself with a reason, reword it, or remove it.
        </p>
        <ol className="mt-4 space-y-2">
          <CheckRow done={pendingFacts === 0} n={1} title={`Facts backed by a source: ${okFacts} of ${activeFacts}`}>
            {pendingFacts > 0 && !locked && (
              <Button variant="secondary" className="mt-2" loading={verify.isPending} onClick={() => verify.mutate()}>
                🔍 Find sources automatically
              </Button>
            )}
            {pendingFacts > 0 && <span className="ml-2 text-xs text-muted">or open a fact below to decide yourself</span>}
          </CheckRow>
          <CheckRow done={item.safetyChecked} n={2} title="Safety review">
            <label className="mt-1 flex items-start gap-2 text-sm text-muted">
              <input type="checkbox" className="mt-0.5" checked={item.safetyChecked} onChange={(e) => safety.mutate(e.target.checked)} />
              I checked it is safe, suits the audience, is original, and I have the rights to everything used
            </label>
          </CheckRow>
          <CheckRow done={locked} n={3} title="Lock the checked facts">
            {!locked && (
              <>
                <p className="text-xs text-muted">Locking saves exactly what was checked, so the script can only use those facts. Later changes need a new check.</p>
                <Button className="mt-2" loading={finalize.isPending} onClick={() => finalize.mutate()}>
                  Lock facts
                </Button>
              </>
            )}
          </CheckRow>
        </ol>
        <div className="mt-3">
          <Progress job={progress} />
        </div>
        {!!gate.data?.blockers.length && (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-muted hover:text-ink">Details ({gate.data.blockers.length} open item{gate.data.blockers.length === 1 ? '' : 's'})</summary>
            <ul className="mt-2 space-y-1 text-rose-700">
              {gate.data.blockers.map((b, i) => (
                <li key={i}>• {b.reason}</li>
              ))}
            </ul>
          </details>
        )}
        {gate.data?.allowed && <p className="mt-4 text-sm font-medium text-emerald-700">✓ All set. The script can be written.</p>}
      </Card>

      {r.claims.length === 0 ? (
        <Empty title="No facts found in this idea">Nothing needs a source. Tick the safety review and lock to continue.</Empty>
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
            <p className="label">Sources</p>
            {c.evidence.length === 0 ? (
              <p className="text-sm text-muted">No source found yet.</p>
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
            <p className="label">History</p>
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
                <span className="label">Your reason (required)</span>
                <input className="input" placeholder="e.g. Confirmed on the NASA website" value={rationale} onChange={(e) => setRationale(e.target.value)} />
              </label>
              <label className="block">
                <span className="label">New wording (used by “Reword”)</span>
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

function CheckRow({ done, n, title, children }: { done: boolean; n: number; title: string; children?: ReactNode }) {
  return (
    <li className={`flex gap-3 rounded-lg border p-3 ${done ? 'border-emerald-200 bg-emerald-50/50' : 'border-line'}`}>
      <span
        aria-hidden="true"
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${done ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'}`}
      >
        {done ? '✓' : n}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">
          {title}
          <span className="sr-only">{done ? ' (done)' : ' (to do)'}</span>
        </p>
        {!done && children}
        {done && n === 2 && children}
      </div>
    </li>
  );
}
