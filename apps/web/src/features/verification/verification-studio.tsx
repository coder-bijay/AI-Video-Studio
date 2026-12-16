'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@uvs/api-client';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState, Spinner } from '@/components/ui/states';
import { useLiveJob } from '@/lib/jobs';
import { formatDate } from '@/lib/labels';
import { useResearchReports } from '@/features/research/api';
import {
  type Claim,
  type ClaimStatus,
  type ClaimType,
  type Gate,
  type ReviewDecision,
  useAddClaim,
  useClaimReviews,
  useClaims,
  useEditClaim,
  useFinalize,
  useGate,
  useReviewClaim,
  useStartVerification,
  verificationKeys,
} from './api';

type Tone = 'green' | 'amber' | 'red' | 'neutral' | 'indigo';
export const CLAIM_STATUS: Record<ClaimStatus, { label: string; tone: Tone; help: string }> = {
  VERIFIED: { label: 'Verified', tone: 'green', help: 'Supported by enough credible evidence.' },
  PARTIALLY_VERIFIED: {
    label: 'Partially verified',
    tone: 'amber',
    help: 'Evidence supports only part of it, or too few sources. Narrow it or add sources.',
  },
  UNVERIFIED: { label: 'Unverified', tone: 'red', help: 'No adequate supporting evidence.' },
  CONTRADICTED: {
    label: 'Contradicted',
    tone: 'red',
    help: 'Credible evidence conflicts with it.',
  },
  OUTDATED: { label: 'Outdated', tone: 'amber', help: 'Only stale sources support it.' },
  NEEDS_HUMAN_REVIEW: {
    label: 'Needs review',
    tone: 'indigo',
    help: 'High-risk, disputed or flagged. A person must decide.',
  },
  NOT_APPLICABLE: {
    label: 'Creative',
    tone: 'neutral',
    help: 'A creative element with no real-world assertion.',
  },
};
const APPROVABLE: ClaimStatus[] = ['NEEDS_HUMAN_REVIEW', 'PARTIALLY_VERIFIED', 'OUTDATED'];
const DECISION_LABELS: Record<ReviewDecision, string> = {
  APPROVE: 'Approve',
  REJECT: 'Reject',
  REMOVE: 'Remove from script',
  RESTORE: 'Restore',
};
const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
const inputClass =
  'rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';

export function GateBanner({ gate }: { gate: Gate }) {
  if (gate.allowed)
    return (
      <div
        role="status"
        className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
      >
        {gate.path === 'FICTIONAL'
          ? 'Fiction: factual sourcing is not required. Safety and rights checks still run on the script.'
          : gate.path === 'UNCHECKED'
            ? 'You can write the script. Fact-checking is off for this video, so nothing was verified: the AI writes only well-known facts, carefully worded; check anything important yourself.'
            : 'Verification passed. Script generation is allowed for this content.'}
      </div>
    );
  return (
    <div
      role="alert"
      className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
    >
      <p className="font-semibold">Script generation is blocked</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {gate.issues.map((i) => (
          <li key={`${i.code}-${i.claimId ?? ''}`}>{i.message}</li>
        ))}
      </ul>
    </div>
  );
}

export function VerificationStudio({ itemId }: { itemId: string }) {
  const reports = useResearchReports(itemId);
  const gate = useGate(itemId);
  const report = reports.data?.find((r) => r.status === 'COMPLETED');
  return (
    <section aria-labelledby="verification-heading" className="space-y-4">
      <div>
        <h2 id="verification-heading" className="text-lg font-semibold">
          Verification Studio
        </h2>
        <p className="text-sm text-zinc-500">
          Each claim the video makes is checked against the quoted evidence. The server enforces the
          result: unverified claims block script generation.
        </p>
      </div>
      {gate.data ? <GateBanner gate={gate.data} /> : null}
      {gate.isError ? <ErrorState message="Could not load the verification status." /> : null}
      {reports.isPending ? (
        <LoadingState />
      ) : report ? (
        <Claims reportId={report.id} itemId={itemId} />
      ) : gate.data?.path === 'FICTIONAL' ? null : (
        <EmptyState
          title="Complete research first"
          description="Claims are verified against a research snapshot."
        />
      )}
    </section>
  );
}

function Claims({ reportId, itemId }: { reportId: string; itemId: string }) {
  const qc = useQueryClient();
  const claims = useClaims(reportId);
  const start = useStartVerification(reportId, itemId);
  const finalize = useFinalize(reportId, itemId);
  const add = useAddClaim(reportId, itemId);
  const [text, setText] = useState('');
  const [type, setType] = useState<ClaimType>('FACTUAL');
  const job = useLiveJob(claims.data?.job ?? null, () => {
    void qc.invalidateQueries({ queryKey: verificationKeys.claims(reportId) });
    void qc.invalidateQueries({ queryKey: verificationKeys.gate(itemId) });
  });

  if (claims.isPending) return <LoadingState label="Loading claims" />;
  if (claims.isError)
    return <ErrorState message="Could not load claims." onRetry={() => void claims.refetch()} />;
  const { claims: list, latestSnapshot, contentType } = claims.data;
  const running = job?.status === 'QUEUED' || job?.status === 'RUNNING';
  const canCreative = contentType === 'MIXED' || contentType === 'FICTIONAL';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          onClick={() => {
            start.mutate();
          }}
          disabled={running || start.isPending}
        >
          {list.length ? 'Re-check claims' : 'Extract and verify claims'}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            finalize.mutate();
          }}
          disabled={running || finalize.isPending || !list.length}
        >
          Finalise verification
        </Button>
        {latestSnapshot ? (
          <span className="text-sm text-zinc-500">
            Snapshot v{latestSnapshot.version} · {latestSnapshot.passed ? 'passed' : 'blocked'} ·{' '}
            {formatDate(latestSnapshot.createdAt)}
          </span>
        ) : null}
      </div>
      {running ? (
        <div aria-live="polite">
          <Spinner label="Checking claims against the evidence" />
        </div>
      ) : null}
      {job?.status === 'FAILED' ? (
        <ErrorState title="Verification failed" message={job.error ?? 'Try again.'} />
      ) : null}
      {[start, finalize].map((m, i) =>
        m.isError ? (
          <p key={i} role="alert" className="text-sm text-red-700 dark:text-red-300">
            {errText(m.error, 'Something went wrong.')}
          </p>
        ) : null,
      )}

      {list.length ? (
        <ul className="space-y-3">
          {list.map((c) => (
            <ClaimCard
              key={c.id}
              claim={c}
              reportId={reportId}
              itemId={itemId}
              canCreative={canCreative}
            />
          ))}
        </ul>
      ) : running ? null : (
        <EmptyState
          title="No claims yet"
          description="Extract claims from the research, or add the claims your video will make."
        />
      )}

      <form
        className="flex flex-wrap items-end gap-2 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate(
            { text: text.trim(), type },
            {
              onSuccess: () => {
                setText('');
              },
            },
          );
        }}
      >
        <label className="flex grow flex-col text-xs text-zinc-500">
          Add a claim the video will make
          <input
            value={text}
            onChange={(e) => {
              setText(e.target.value);
            }}
            minLength={8}
            maxLength={500}
            className={`mt-1 ${inputClass}`}
          />
        </label>
        {canCreative ? (
          <label className="flex flex-col text-xs text-zinc-500">
            Kind
            <select
              value={type}
              onChange={(e) => {
                setType(e.target.value as ClaimType);
              }}
              className={`mt-1 ${inputClass}`}
            >
              <option value="FACTUAL">Factual</option>
              <option value="CREATIVE">Creative (invented)</option>
            </select>
          </label>
        ) : null}
        <Button type="submit" disabled={add.isPending || text.trim().length < 8}>
          Add and check
        </Button>
        {add.isError ? (
          <p role="alert" className="w-full text-xs text-red-700 dark:text-red-300">
            {errText(add.error, 'Could not add the claim.')}
          </p>
        ) : null}
      </form>
    </div>
  );
}

function ClaimCard({
  claim: c,
  reportId,
  itemId,
  canCreative,
}: {
  claim: Claim;
  reportId: string;
  itemId: string;
  canCreative: boolean;
}) {
  const review = useReviewClaim(reportId, itemId);
  const edit = useEditClaim(reportId, itemId);
  const [decision, setDecision] = useState<ReviewDecision | null>(null);
  const [rationale, setRationale] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(c.text);
  const [showHistory, setShowHistory] = useState(false);
  const history = useClaimReviews(c.id, showHistory);
  const st = CLAIM_STATUS[c.status];
  const decisions: ReviewDecision[] = c.removed
    ? ['RESTORE']
    : [
        ...(APPROVABLE.includes(c.status) && c.evidence.some((e) => e.stance === 'SUPPORTS')
          ? (['APPROVE'] as const)
          : []),
        ...(c.status !== 'UNVERIFIED' && c.status !== 'NOT_APPLICABLE'
          ? (['REJECT'] as const)
          : []),
        'REMOVE',
      ];
  const small = 'px-2 py-1 text-xs';

  return (
    <li
      className={`rounded-lg border p-4 ${
        c.removed
          ? 'border-dashed border-zinc-300 opacity-70 dark:border-zinc-700'
          : 'border-zinc-200 dark:border-zinc-800'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        {editing ? (
          <form
            className="flex w-full flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              edit.mutate(
                { id: c.id, text: draft.trim() },
                {
                  onSuccess: () => {
                    setEditing(false);
                  },
                },
              );
            }}
          >
            <label className="sr-only" htmlFor={`edit-${c.id}`}>
              Claim text
            </label>
            <input
              id={`edit-${c.id}`}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
              }}
              minLength={8}
              maxLength={500}
              className={`grow ${inputClass}`}
            />
            <Button type="submit" disabled={edit.isPending || draft.trim().length < 8}>
              Save and re-check
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setEditing(false);
                setDraft(c.text);
              }}
            >
              Cancel
            </Button>
          </form>
        ) : (
          <p className={`font-medium ${c.removed ? 'line-through' : ''}`}>{c.text}</p>
        )}
        <div className="flex flex-wrap gap-1">
          <Badge tone={st.tone}>{st.label}</Badge>
          {c.humanDecided ? <Badge>Human decision</Badge> : null}
          {c.removed ? <Badge>Removed</Badge> : null}
          {c.timeSensitive ? <Badge tone="amber">Time-sensitive</Badge> : null}
        </div>
      </div>
      <p className="mt-1 text-xs text-zinc-500">
        {st.help} {c.reasons.join(' · ')}
      </p>
      {edit.isError ? (
        <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-300">
          {errText(edit.error, 'Could not save.')}
        </p>
      ) : null}

      {c.evidence.length ? (
        <ul className="mt-3 space-y-2" aria-label="Evidence">
          {c.evidence.map((e) => (
            <li key={e.id} className="text-sm">
              <div className="mb-0.5 flex flex-wrap items-center gap-1.5 text-xs">
                <Badge
                  tone={
                    e.stance === 'SUPPORTS'
                      ? 'green'
                      : e.stance === 'CONTRADICTS'
                        ? 'red'
                        : 'neutral'
                  }
                >
                  {e.stance === 'SUPPORTS'
                    ? 'Supports'
                    : e.stance === 'CONTRADICTS'
                      ? 'Contradicts'
                      : 'Context'}
                </Badge>
                {e.stale ? <Badge tone="amber">Stale</Badge> : null}
                {e.flagged ? <Badge tone="amber">Flagged source</Badge> : null}
                <a
                  href={e.source.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="text-indigo-700 hover:underline dark:text-indigo-300"
                >
                  {e.source.publisher ?? e.source.title ?? e.source.site}
                </a>
              </div>
              <blockquote className="border-l-2 border-zinc-300 pl-3 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300">
                {e.excerpt}
              </blockquote>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-1">
        {decisions.map((d) => (
          <Button
            key={d}
            variant="ghost"
            className={small}
            aria-expanded={decision === d}
            onClick={() => {
              setDecision(decision === d ? null : d);
            }}
          >
            {DECISION_LABELS[d]}
          </Button>
        ))}
        {!c.removed ? (
          <Button
            variant="ghost"
            className={small}
            onClick={() => {
              setEditing(true);
            }}
          >
            Edit
          </Button>
        ) : null}
        {canCreative && !c.removed ? (
          <Button
            variant="ghost"
            className={small}
            onClick={() => {
              edit.mutate({ id: c.id, type: c.type === 'FACTUAL' ? 'CREATIVE' : 'FACTUAL' });
            }}
          >
            {c.type === 'FACTUAL' ? 'Mark creative' : 'Mark factual'}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          className={small}
          aria-expanded={showHistory}
          onClick={() => {
            setShowHistory((v) => !v);
          }}
        >
          {showHistory ? 'Hide history' : 'History'}
        </Button>
      </div>

      {decision ? (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            review.mutate(
              { id: c.id, decision, rationale: rationale.trim() },
              {
                onSuccess: () => {
                  setDecision(null);
                  setRationale('');
                },
              },
            );
          }}
        >
          <label className="flex grow flex-col text-xs text-zinc-500">
            Why “{DECISION_LABELS[decision].toLowerCase()}”? (recorded with your name and the policy
            version)
            <input
              autoFocus
              required
              minLength={10}
              maxLength={1000}
              value={rationale}
              onChange={(e) => {
                setRationale(e.target.value);
              }}
              className={`mt-1 ${inputClass}`}
            />
          </label>
          <Button type="submit" disabled={review.isPending || rationale.trim().length < 10}>
            Record decision
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setDecision(null);
            }}
          >
            Cancel
          </Button>
          {review.isError ? (
            <p role="alert" className="w-full text-xs text-red-700 dark:text-red-300">
              {errText(review.error, 'Could not record the decision.')}
            </p>
          ) : null}
        </form>
      ) : null}

      {showHistory ? (
        <div className="mt-2 text-xs">
          {history.isPending ? (
            <Spinner label="Loading history" />
          ) : (
            <ol className="space-y-0.5">
              {history.data?.map((h) => (
                <li key={h.id}>
                  <span className="font-medium">
                    {h.reviewerType === 'HUMAN' ? 'You' : 'Automatic check'}
                  </span>{' '}
                  · {h.decision.toLowerCase()} → {CLAIM_STATUS[h.toStatus].label} ·{' '}
                  {formatDate(h.createdAt)} · {h.rationale}{' '}
                  <span className="text-zinc-400">
                    ({h.policyVersion}, rev {h.claimRevision})
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      ) : null}
    </li>
  );
}
