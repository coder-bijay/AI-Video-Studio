'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Badge, Button, Card, Empty, Loading, Progress } from '@/components/ui';
import { api, fmtDate, useJob } from '@/lib/api';
import { useGlobalSettings } from '@/lib/setup';
import { errorText, useUI } from '@/lib/store';
import type { Claim, ContentItem, Gate, Report } from './types';

const DECISION: Record<string, string> = { APPROVE: 'Approved', REJECT: 'Marked wrong', REMOVE: 'Left out', REWORD: 'Reworded' };
const isSettled = (c: Claim) => c.removed || c.status === 'VERIFIED' || c.status === 'NOT_APPLICABLE';
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

/**
 * Phase 6 — fact-check. One checklist (facts → safety → lock) and one card per fact with three
 * plain choices: back it with a link, reword it, or drop it. The server gate still decides.
 */
export function VerificationPanel({
  item,
  reportId,
  onChange,
  onLocked,
  onRestart,
}: {
  item: ContentItem;
  reportId: string | null;
  onChange: () => void;
  /** Called after the facts are locked and the script step is open. */
  onLocked?: () => void;
  /** Starts a fresh fact-check (new research report). */
  onRestart?: () => void;
}) {
  const toast = useUI((s) => s.toast);
  const settings = useGlobalSettings();
  const searchOff = settings.data?.providers.search?.name === 'none';
  const [job, setJob] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const report = useQuery({ queryKey: ['report', reportId], queryFn: () => api.get<Report>(`/research-reports/${reportId}`), enabled: !!reportId });
  const gate = useQuery({ queryKey: ['gate', item.id], queryFn: () => api.get<Gate>(`/content-items/${item.id}/gate`) });
  const progress = useJob(job, () => {
    void report.refetch().then((r) => {
      const left = r.data?.claims.filter((c) => c.mandatory && !isSettled(c)).length ?? 0;
      if (left > 0) toast('info', `No source found automatically for ${left} fact${left === 1 ? '' : 's'}. Add a link to each one yourself.`);
    });
    void gate.refetch();
  });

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
      refresh();
      if (r.gate.allowed) {
        toast('success', 'Facts locked. Next: the script.');
        onLocked?.();
      } else toast('info', r.gate.blockers[0]?.reason ?? 'Some items are still open.');
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const safety = useMutation({
    mutationFn: (v: boolean) => api.patch(`/content-items/${item.id}`, { safetyChecked: v }),
    onSuccess: refresh,
    onError: (e) => toast('error', errorText(e)),
  });

  if (!reportId) return <Empty title="Nothing to check yet">Start the fact-check first.</Empty>;
  if (report.isLoading || !report.data) return <Loading />;
  const r = report.data;
  const locked = r.status === 'FINALIZED';
  const facts = r.claims.filter((c) => c.mandatory || c.type === 'CREATIVE');
  const okFacts = facts.filter(isSettled).length;
  const factsDone = okFacts === facts.length;
  const readyToLock = factsDone && item.safetyChecked;
  const open = (id: string) => {
    setOpenId(id);
    document.getElementById(`fact-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  // The lock button sits right above; the list is for things only the person can settle.
  const todo = (gate.data?.blockers ?? []).filter((b) => b.kind !== 'lock' && !/finalized research report/i.test(b.reason));
  const factNo = new Map(r.claims.map((c, i) => [c.id, i + 1]));
  // The card already shows the fact's text, so name it by number and keep only what is wrong.
  const todoText = (b: Gate['blockers'][number]) =>
    b.claimId && factNo.has(b.claimId) ? `Fact ${factNo.get(b.claimId)} ${b.reason.replace(/^".*?" /, '')}` : b.reason;

  return (
    <div className="space-y-5">
      {locked && gate.data && !gate.data.allowed && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <p className="font-medium">These facts were locked while some were still unchecked, so the script cannot use them.</p>
          <p className="mt-1">Start the fact-check again; the facts are re-read from your idea.</p>
          {onRestart && (
            <Button className="mt-3" onClick={onRestart}>
              Start the fact-check again
            </Button>
          )}
        </div>
      )}

      <Card title="Check the facts" actions={gate.data && <Badge tone={gate.data.allowed ? 'green' : 'amber'}>{gate.data.allowed ? 'OPEN' : 'BLOCKED'}</Badge>}>
        <p className="text-sm text-muted">
          The video only says things you can back up. Nothing is invented: for each fact below, add a link that proves it, change the wording, or remove it from
          the video.
        </p>
        <ol className="mt-4 space-y-2">
          <CheckRow done={factsDone} n={1} title={`Back up each fact: ${okFacts} of ${facts.length} done`}>
            {!locked && !factsDone && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {!searchOff && (
                  <Button
                    variant="secondary"
                    loading={verify.isPending || (!!progress && !['COMPLETED', 'FAILED'].includes(progress.status))}
                    onClick={() => verify.mutate()}
                  >
                    🔍 Search for sources automatically
                  </Button>
                )}
                <span className="text-xs text-muted">
                  {searchOff
                    ? 'Automatic search is off on this server. Open each fact below and paste a link.'
                    : 'or open a fact below and paste a link yourself'}
                </span>
              </div>
            )}
          </CheckRow>
          <CheckRow done={item.safetyChecked} n={2} title="Safety review" keepChildren>
            <label className="mt-1 flex items-start gap-2 text-sm text-muted">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={item.safetyChecked}
                disabled={locked || safety.isPending}
                onChange={(e) => safety.mutate(e.target.checked)}
              />
              It is safe, suits the audience, is original, and I have the rights to everything used
            </label>
          </CheckRow>
          <CheckRow done={locked} n={3} title="Lock the facts">
            {!locked && (
              <>
                <p className="text-xs text-muted">The script can only use the facts as they are when you lock them.</p>
                <Button className="mt-2" disabled={!readyToLock} loading={finalize.isPending} onClick={() => finalize.mutate()}>
                  Lock facts & continue →
                </Button>
                {!readyToLock && <span className="ml-2 text-xs text-muted">Finish steps 1 and 2 first.</span>}
              </>
            )}
          </CheckRow>
        </ol>
        <div className="mt-3">
          <Progress job={progress} />
        </div>
        {!gate.data?.allowed && !locked && todo.length > 0 && (
          <div className="mt-4">
            <p className="label">Still to do</p>
            <ul className="space-y-1.5 text-sm">
              {todo.map((b, i) => (
                <li key={i} className="flex items-start justify-between gap-3 rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
                  <span>{todoText(b)}</span>
                  {b.claimId && (
                    <button className="shrink-0 text-xs font-medium text-brand hover:underline" onClick={() => open(b.claimId!)}>
                      Fix this →
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {gate.data?.allowed && <p className="mt-4 text-sm font-medium text-emerald-700">✓ All set. The script can be written.</p>}
      </Card>

      {r.claims.length === 0 ? (
        <Empty title="No facts to check">Nothing in this idea needs a source. Tick the safety review and lock to continue.</Empty>
      ) : (
        <div className="space-y-3">
          {r.claims.map((c, i) => (
            <ClaimCard
              key={c.id}
              n={i + 1}
              claim={c}
              reportId={r.id}
              locked={locked}
              open={openId === c.id}
              onToggle={() => setOpenId(openId === c.id ? null : c.id)}
              onChange={refresh}
            />
          ))}
        </div>
      )}
    </div>
  );
}

type Mode = 'source' | 'approve' | 'reword' | 'remove';

function ClaimCard({
  n,
  claim: c,
  reportId,
  locked,
  open,
  onToggle,
  onChange,
}: {
  n: number;
  claim: Claim;
  reportId: string;
  locked: boolean;
  open: boolean;
  onToggle: () => void;
  onChange: () => void;
}) {
  const toast = useUI((s) => s.toast);
  const story = c.type === 'CREATIVE';
  const settled = isSettled(c);
  const supporting = c.evidence.filter((e) => e.relation === 'SUPPORTS' && !e.excluded);
  const [mode, setMode] = useState<Mode>(supporting.length ? 'approve' : 'source');
  const [src, setSrc] = useState({ url: '', summary: '', publisher: '', confirms: true });
  const [rationale, setRationale] = useState('');
  const [newText, setNewText] = useState(c.text);

  const review = (decision: 'APPROVE' | 'REJECT' | 'REMOVE' | 'REWORD', why: string) =>
    api.post(`/claims/${c.id}/review`, decision === 'REWORD' ? { decision, rationale: why, newText } : { decision, rationale: why });

  const decide = useMutation({
    mutationFn: ({ decision, why }: { decision: 'APPROVE' | 'REMOVE' | 'REWORD'; why: string }) => review(decision, why),
    onSuccess: (_r, v) => {
      setRationale('');
      toast(
        'success',
        v.decision === 'APPROVE'
          ? `Fact ${n} approved`
          : v.decision === 'REMOVE'
            ? `Fact ${n} removed from the video`
            : `Fact ${n} reworded; add a source for the new wording`,
      );
      if (v.decision === 'REWORD') setMode('source');
      onChange();
    },
    onError: (e) => toast('error', errorText(e)),
  });
  // A person-supplied link, then (when it confirms the fact) their approval citing it.
  const addSource = useMutation({
    mutationFn: async () => {
      const publisher = src.publisher.trim() || hostOf(src.url) || 'Website';
      await api.post(`/research-reports/${reportId}/evidence`, {
        claimId: c.id,
        url: src.url.trim(),
        title: publisher,
        publisher,
        type: 'OTHER',
        relation: src.confirms ? 'SUPPORTS' : 'CONTRADICTS',
        summary: src.summary.trim(),
      });
      if (src.confirms) await review('APPROVE', `Checked against ${publisher}: ${src.summary.trim()}`.slice(0, 500));
      return src.confirms;
    },
    onSuccess: (confirms) => {
      setSrc({ url: '', summary: '', publisher: '', confirms: true });
      toast(
        confirms ? 'success' : 'info',
        confirms ? `Fact ${n} backed by your source and approved` : `Saved. That source disagrees, so reword fact ${n} or remove it.`,
      );
      if (!confirms) setMode('reword');
      onChange();
    },
    onError: (e) => toast('error', errorText(e)),
  });

  const status = c.removed ? 'Removed from the video' : settled ? (story ? 'Story element, no source needed' : 'Backed up') : null;
  const tone = c.removed ? 'border-dashed border-line opacity-70' : settled ? 'border-emerald-200 bg-emerald-50/40' : 'border-amber-200';

  return (
    <div id={`fact-${c.id}`} className={`scroll-mt-24 rounded-xl border bg-white p-4 ${tone}`}>
      <button className="flex w-full items-start justify-between gap-3 text-left" onClick={onToggle} aria-expanded={open}>
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">{story ? `Story element ${n}` : `Fact ${n}`}</p>
          <p className={`mt-0.5 text-sm font-medium ${c.removed ? 'line-through' : ''}`}>{c.text}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {status ? <span className="text-xs font-medium text-emerald-700">✓ {status}</span> : <Badge>{c.status}</Badge>}
            {c.riskLevel !== 'LOW' && <Badge>{c.riskLevel}</Badge>}
            {c.timeSensitive && <Badge tone="amber">Needs a recent source</Badge>}
          </div>
        </div>
        <span className="shrink-0 text-sm font-medium text-brand">{open ? 'Close' : settled || locked ? 'Details' : 'Check it →'}</span>
      </button>

      {open && (
        <div className="mt-4 space-y-4 border-t border-line pt-4">
          {c.evidence.length > 0 && (
            <div>
              <p className="label">Sources</p>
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
            </div>
          )}

          {!locked && !c.removed && !settled && (
            <div className="space-y-3">
              {story ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button loading={decide.isPending} onClick={() => decide.mutate({ decision: 'APPROVE', why: 'Invented story element, no source needed' })}>
                    ✓ It is made up for the story, no source needed
                  </Button>
                </div>
              ) : (
                <>
                  <p className="text-sm font-medium">What do you want to do with this fact?</p>
                  <div role="tablist" aria-label={`Choices for fact ${n}`} className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ...(supporting.length ? [['approve', '✓ Sources look right']] : []),
                        ['source', supporting.length ? '+ Add another link' : '🔗 Add a source link'],
                        ['reword', '✎ Change the wording'],
                        ['remove', '✕ Leave it out'],
                      ] as [Mode, string][]
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        role="tab"
                        aria-selected={mode === m}
                        onClick={() => setMode(m)}
                        className={`rounded-full px-3 py-1.5 text-sm ${mode === m ? 'bg-brand text-white' : 'bg-slate-100 hover:bg-slate-200'}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {mode === 'approve' && (
                    <form
                      className="space-y-2 rounded-lg bg-slate-50 p-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        decide.mutate({ decision: 'APPROVE', why: rationale.trim() || 'I read the sources above and they confirm this fact' });
                      }}
                    >
                      <p className="text-sm text-muted">Open the sources above. If they really say this, approve it.</p>
                      <input
                        className="input"
                        aria-label="Note (optional)"
                        placeholder="Note (optional), e.g. Confirmed in the second paragraph"
                        value={rationale}
                        onChange={(e) => setRationale(e.target.value)}
                      />
                      <Button type="submit" loading={decide.isPending}>
                        Approve fact {n}
                      </Button>
                    </form>
                  )}

                  {mode === 'source' && (
                    <form
                      className="grid gap-2 rounded-lg bg-slate-50 p-3 md:grid-cols-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        addSource.mutate();
                      }}
                    >
                      <p className="text-sm text-muted md:col-span-2">
                        Paste a page that states this fact, e.g. National Geographic, a museum, an encyclopedia or a .gov/.edu site.
                      </p>
                      <label className="block md:col-span-2">
                        <span className="label">Link</span>
                        <input
                          className="input"
                          type="url"
                          required
                          placeholder="https://…"
                          value={src.url}
                          onChange={(e) => setSrc({ ...src, url: e.target.value })}
                        />
                      </label>
                      <label className="block">
                        <span className="label">What does the page say? (your words)</span>
                        <input
                          className="input"
                          required
                          placeholder="e.g. Lions live in groups called prides"
                          value={src.summary}
                          onChange={(e) => setSrc({ ...src, summary: e.target.value })}
                        />
                      </label>
                      <label className="block">
                        <span className="label">Website name (optional)</span>
                        <input
                          className="input"
                          placeholder={hostOf(src.url) || 'e.g. National Geographic'}
                          value={src.publisher}
                          onChange={(e) => setSrc({ ...src, publisher: e.target.value })}
                        />
                      </label>
                      <label className="flex items-center gap-2 text-sm md:col-span-2">
                        <input type="checkbox" checked={src.confirms} onChange={(e) => setSrc({ ...src, confirms: e.target.checked })} />
                        The page confirms this fact (untick if it says something different)
                      </label>
                      <div className="md:col-span-2">
                        <Button type="submit" loading={addSource.isPending}>
                          {src.confirms ? 'Save source & approve' : 'Save source'}
                        </Button>
                      </div>
                    </form>
                  )}

                  {mode === 'reword' && (
                    <form
                      className="space-y-2 rounded-lg bg-slate-50 p-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        decide.mutate({ decision: 'REWORD', why: rationale.trim() || 'Reworded by the owner' });
                      }}
                    >
                      <label className="block">
                        <span className="label">New wording</span>
                        <textarea className="input min-h-16" value={newText} onChange={(e) => setNewText(e.target.value)} />
                      </label>
                      <p className="text-xs text-muted">The new wording needs its own source afterwards.</p>
                      <Button type="submit" disabled={newText.trim().length < 3 || newText.trim() === c.text.trim()} loading={decide.isPending}>
                        Save wording
                      </Button>
                    </form>
                  )}

                  {mode === 'remove' && (
                    <div className="space-y-2 rounded-lg bg-slate-50 p-3">
                      <p className="text-sm text-muted">The video will not mention this fact. You cannot undo this; a re-created video starts fresh.</p>
                      <Button
                        variant="danger"
                        loading={decide.isPending}
                        onClick={() => decide.mutate({ decision: 'REMOVE', why: 'Left out of the video by the owner' })}
                      >
                        Leave fact {n} out
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {c.reviews.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted hover:text-ink">History ({c.reviews.length})</summary>
              <ul className="mt-2 space-y-1">
                {c.reviews.map((rv) => (
                  <li key={rv.id}>
                    <Badge tone={rv.reviewerType === 'HUMAN' ? 'blue' : 'gray'}>{rv.reviewerType === 'HUMAN' ? 'You' : 'Automatic check'}</Badge>{' '}
                    {rv.reviewerType === 'HUMAN' ? `${DECISION[rv.decision] ?? rv.decision.toLowerCase()} · ` : ''}
                    <Badge>{rv.resultingStatus}</Badge> {rv.rationale} <span className="text-muted">({fmtDate(rv.createdAt)})</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

function CheckRow({ done, n, title, keepChildren, children }: { done: boolean; n: number; title: string; keepChildren?: boolean; children?: ReactNode }) {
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
        {(!done || keepChildren) && children}
      </div>
    </li>
  );
}
