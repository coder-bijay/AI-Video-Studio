'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@uvs/api-client';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState, Spinner } from '@/components/ui/states';
import { useLiveJob } from '@/lib/jobs';
import { formatDate, RISK_LABELS, RISK_TONES } from '@/lib/labels';
import {
  researchKeys,
  type ResearchReport,
  type Source,
  type SourceAction,
  type SourceStatus,
  useCreateSnapshot,
  useResearchReport,
  useResearchReports,
  useSourceAction,
  useSourceAudit,
  useStartResearch,
} from './api';

const STATUS: Record<SourceStatus, { label: string; tone: 'green' | 'amber' | 'red' | 'neutral' }> =
  {
    OK: { label: 'Usable', tone: 'green' },
    STALE: { label: 'Stale', tone: 'amber' },
    INACCESSIBLE: { label: 'Inaccessible', tone: 'red' },
    BLOCKED: { label: 'Blocked', tone: 'red' },
    NO_EVIDENCE: { label: 'No evidence', tone: 'neutral' },
  };

const plural = (n: number, word: string) => `${String(n)} ${word}${n === 1 ? '' : 's'}`;

const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export function ResearchStudio({ itemId }: { itemId: string }) {
  const reports = useResearchReports(itemId);
  const start = useStartResearch(itemId);
  const [selected, setSelected] = useState<string | null>(null);
  const [extra, setExtra] = useState('');
  const [links, setLinks] = useState('');

  if (reports.isPending) return <LoadingState label="Loading research" />;
  if (reports.isError)
    return <ErrorState message="Could not load research." onRetry={() => void reports.refetch()} />;
  const list = reports.data;
  const current = list.find((r) => r.id === selected) ?? list[0] ?? null;
  const busy = list.some((r) => r.status === 'QUEUED' || r.status === 'RUNNING');

  const run = () => {
    const extraQueries = extra
      .split(',')
      .map((q) => q.trim())
      .filter((q) => q.length >= 2)
      .slice(0, 3);
    const sourceUrls = [
      ...new Set(
        links
          .split(/[\s,]+/)
          .map((u) => u.trim())
          .filter((u) => /^https?:\/\//i.test(u)),
      ),
    ].slice(0, 5);
    start.mutate(
      { extraQueries, sourceUrls },
      {
        // The terms and links stay in the boxes, so "Run research again" reuses them.
        onSuccess: (r) => {
          setSelected(r.report.id);
        },
      },
    );
  };

  return (
    <section aria-labelledby="research-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="research-heading" className="text-lg font-semibold">
            Research Studio
          </h2>
          <p className="text-sm text-zinc-500">
            Sources are retrieved from the web and quoted word for word. Nothing is invented.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col text-xs text-zinc-500">
            Extra search terms (optional, comma-separated)
            <input
              value={extra}
              onChange={(e) => {
                setExtra(e.target.value);
              }}
              maxLength={300}
              disabled={busy}
              className="mt-1 w-64 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
          </label>
          <label className="flex flex-col text-xs text-zinc-500">
            Your own pages to read (optional, up to 5 links)
            <input
              value={links}
              onChange={(e) => {
                setLinks(e.target.value);
              }}
              maxLength={2600}
              disabled={busy}
              placeholder="https://your-site.com/product"
              aria-describedby="research-links-help"
              className="mt-1 w-72 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
            <span id="research-links-help" className="mt-1 max-w-72 text-[11px] text-zinc-500">
              Your product page, official site or reviews. Separate several links with commas or
              spaces. Read and checked like any other source.
            </span>
          </label>
          <Button onClick={run} disabled={busy || start.isPending}>
            {list.length ? 'Run research again' : 'Start research'}
          </Button>
        </div>
      </div>
      {start.isError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {errText(start.error, 'Could not start research.')}
        </p>
      ) : null}

      {list.length > 1 ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-zinc-500">Runs:</span>
          {list.map((r, i) => (
            <button
              key={r.id}
              type="button"
              onClick={() => {
                setSelected(r.id);
              }}
              aria-pressed={current?.id === r.id}
              className={`rounded-full border px-2.5 py-0.5 text-xs ${
                current?.id === r.id
                  ? 'border-indigo-600 text-indigo-700 dark:text-indigo-300'
                  : 'border-zinc-300 text-zinc-600 dark:border-zinc-700 dark:text-zinc-400'
              }`}
            >
              #{list.length - i} · {r.status.toLowerCase()}
            </button>
          ))}
        </div>
      ) : null}

      {current ? (
        <ReportView key={current.id} summary={current} itemId={itemId} />
      ) : (
        <EmptyState
          title="No research yet"
          description="Start research to gather sources for this idea. The plan follows your rules, the topic's risk and how fresh the facts need to be."
        />
      )}
    </section>
  );
}

function ReportView({ summary, itemId }: { summary: ResearchReport; itemId: string }) {
  const qc = useQueryClient();
  const report = useResearchReport(summary.id);
  const data = report.data ?? summary;
  const job = useLiveJob(data.job, () => {
    void qc.invalidateQueries({ queryKey: researchKeys.detail(summary.id) });
    void qc.invalidateQueries({ queryKey: researchKeys.list(itemId) });
    void qc.invalidateQueries({ queryKey: ['content-items', itemId] });
  });
  const snapshot = useCreateSnapshot(summary.id);
  const plan = data.plan;
  const running = data.status === 'QUEUED' || data.status === 'RUNNING';

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">Plan for “{plan.topic}”</h3>
          <Badge tone={RISK_TONES[plan.riskLevel] ?? 'neutral'}>
            {RISK_LABELS[plan.riskLevel] ?? plan.riskLevel}
          </Badge>
          <Badge>
            {plural(plan.minSources, 'source')} ·{' '}
            {plural(plan.minIndependentSites, 'independent site')}
          </Badge>
          <Badge>
            {plan.maxSourceAgeDays ? `Newer than ${String(plan.maxSourceAgeDays)} days` : 'Any age'}
          </Badge>
        </div>
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-zinc-600 dark:text-zinc-400">
          {plan.rationale.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-zinc-500">
          Searches: {plan.queries.join(' · ')}
          {plan.preferredSourceTypes.length
            ? ` — prefers ${plan.preferredSourceTypes.join(', ')}`
            : ''}
        </p>
      </div>

      {running ? (
        <div
          className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
          aria-live="polite"
        >
          <Spinner label={job?.status === 'RUNNING' ? 'Collecting sources' : 'Waiting to start'} />
          <div
            className="mt-3 h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800"
            role="progressbar"
            aria-label="Research progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={job?.progress ?? 0}
          >
            <div
              className="h-full bg-indigo-600 transition-all"
              style={{ width: `${String(job?.progress ?? 0)}%` }}
            />
          </div>
        </div>
      ) : null}

      {data.status === 'FAILED' ? (
        <ErrorState title="Research failed" message={data.error ?? 'Try running it again.'} />
      ) : null}

      {data.status === 'COMPLETED' && report.data ? (
        <>
          <Coverage report={report.data} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              Sources (
              {
                report.data.sources.filter(
                  (s) => !s.excluded && (s.status === 'OK' || s.status === 'STALE'),
                ).length
              }{' '}
              in use)
            </h3>
            <div className="flex items-center gap-2 text-sm">
              {report.data.snapshots[0] ? (
                <span className="text-zinc-500">
                  Snapshot v{report.data.snapshots[0].version} ·{' '}
                  {formatDate(report.data.snapshots[0].createdAt)}
                </span>
              ) : null}
              <Button
                variant="secondary"
                onClick={() => {
                  snapshot.mutate();
                }}
                disabled={snapshot.isPending}
              >
                Save snapshot
              </Button>
            </div>
          </div>
          {snapshot.isError ? (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {errText(snapshot.error, 'Could not save the snapshot.')}
            </p>
          ) : null}
          {report.data.sources.length ? (
            <ul className="space-y-3">
              {report.data.sources.map((s) => (
                <SourceCard key={s.id} source={s} reportId={summary.id} />
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No sources found"
              description="Search returned nothing usable. Try extra search terms, or a more specific topic."
            />
          )}
        </>
      ) : null}
      {data.status === 'COMPLETED' && report.isPending ? <LoadingState /> : null}
    </div>
  );
}

function Coverage({
  report,
}: {
  report: {
    snapshots: {
      summary: { meetsPlan: boolean; gaps: string[]; usable: number; independentSites: number };
    }[];
  };
}) {
  const s = report.snapshots[0]?.summary;
  if (!s) return null;
  return s.meetsPlan ? (
    <p className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
      Coverage meets the plan: {plural(s.usable, 'usable source')} from{' '}
      {plural(s.independentSites, 'independent site')}.
    </p>
  ) : (
    <div
      role="status"
      className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"
    >
      <p className="font-medium">Coverage gaps</p>
      <ul className="list-disc pl-5">
        {s.gaps.map((g) => (
          <li key={g}>{g}</li>
        ))}
      </ul>
    </div>
  );
}

const ACTION_LABELS: Record<SourceAction, string> = {
  exclude: 'Exclude',
  include: 'Include again',
  flag: 'Flag',
  unflag: 'Remove flag',
};

function SourceCard({ source: s, reportId }: { source: Source; reportId: string }) {
  const act = useSourceAction(reportId);
  const [pending, setPending] = useState<SourceAction | null>(null);
  const [reason, setReason] = useState('');
  const [showAudit, setShowAudit] = useState(false);
  const audit = useSourceAudit(s.id, showAudit);
  const st = STATUS[s.status];
  const actions: SourceAction[] = [
    s.excluded ? 'include' : 'exclude',
    s.flagged ? 'unflag' : 'flag',
  ];
  const href = s.finalUrl ?? s.url;

  const submit = () => {
    if (!pending) return;
    act.mutate(
      { sourceId: s.id, action: pending, reason: reason.trim() },
      {
        onSuccess: () => {
          setPending(null);
          setReason('');
        },
      },
    );
  };

  return (
    <li
      className={`rounded-lg border p-4 ${
        s.excluded
          ? 'border-dashed border-zinc-300 opacity-70 dark:border-zinc-700'
          : 'border-zinc-200 dark:border-zinc-800'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium break-words">{s.title || s.site}</p>
          {/* Untrusted URL: no referrer, no opener, never followed by crawlers. */}
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="text-xs break-all text-indigo-700 hover:underline dark:text-indigo-300"
          >
            {href}
          </a>
        </div>
        <div className="flex flex-wrap gap-1">
          <Badge tone={st.tone}>{st.label}</Badge>
          {s.preferred ? <Badge tone="indigo">Preferred source</Badge> : null}
          {s.flagged ? <Badge tone="amber">Flagged</Badge> : null}
          {s.excluded ? <Badge>Excluded</Badge> : null}
        </div>
      </div>
      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-0.5 text-xs text-zinc-600 sm:grid-cols-2 dark:text-zinc-400">
        <div>
          <dt className="inline font-medium">Publisher: </dt>
          <dd className="inline">{s.publisher ?? s.site}</dd>
        </div>
        {s.author ? (
          <div>
            <dt className="inline font-medium">Author: </dt>
            <dd className="inline">{s.author}</dd>
          </div>
        ) : null}
        <div>
          <dt className="inline font-medium">Published: </dt>
          <dd className="inline">{s.publishedAt ? formatDate(s.publishedAt) : 'Unknown'}</dd>
        </div>
        {s.modifiedAt ? (
          <div>
            <dt className="inline font-medium">Updated: </dt>
            <dd className="inline">{formatDate(s.modifiedAt)}</dd>
          </div>
        ) : null}
        <div>
          <dt className="inline font-medium">Retrieved: </dt>
          <dd className="inline">{formatDate(s.retrievedAt)}</dd>
        </div>
        <div>
          <dt className="inline font-medium">Found by: </dt>
          <dd className="inline">
            “{s.query}” via {s.provider}
          </dd>
        </div>
      </dl>
      {s.statusReason ? <p className="mt-1 text-xs text-zinc-500">{s.statusReason}</p> : null}
      {s.exclusionReason ? (
        <p className="mt-1 text-xs text-zinc-500">Excluded: {s.exclusionReason}</p>
      ) : null}
      {s.flagReason ? (
        <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Flag: {s.flagReason}</p>
      ) : null}
      {s.excerpts.length ? (
        <div className="mt-3 space-y-1.5">
          <p className="text-xs font-medium text-zinc-500">Evidence (quoted from the page)</p>
          {s.excerpts.map((e) => (
            <blockquote
              key={e}
              className="border-l-2 border-zinc-300 pl-3 text-sm text-zinc-700 dark:border-zinc-700 dark:text-zinc-300"
            >
              {e}
            </blockquote>
          ))}
        </div>
      ) : null}
      {s.duplicates.length ? (
        <p className="mt-2 text-xs text-zinc-500">Also found at: {s.duplicates.join(', ')}</p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {actions.map((a) => (
          <Button
            key={a}
            variant="ghost"
            className="px-2 py-1 text-xs"
            onClick={() => {
              setPending(pending === a ? null : a);
            }}
            aria-expanded={pending === a}
          >
            {ACTION_LABELS[a]}
          </Button>
        ))}
        <Button
          variant="ghost"
          className="px-2 py-1 text-xs"
          onClick={() => {
            setShowAudit((v) => !v);
          }}
          aria-expanded={showAudit}
        >
          {showAudit ? 'Hide history' : 'History'}
        </Button>
      </div>
      {pending ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="mt-2 flex flex-wrap items-end gap-2"
        >
          <label className="flex grow flex-col text-xs text-zinc-500">
            Reason for “{ACTION_LABELS[pending].toLowerCase()}” (kept in the history)
            <input
              autoFocus
              required
              minLength={3}
              maxLength={500}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
              }}
              className="mt-1 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
          </label>
          <Button type="submit" disabled={act.isPending || reason.trim().length < 3}>
            Save
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setPending(null);
            }}
          >
            Cancel
          </Button>
          {act.isError ? (
            <p role="alert" className="w-full text-xs text-red-700 dark:text-red-300">
              {errText(act.error, 'Could not save.')}
            </p>
          ) : null}
        </form>
      ) : null}
      {showAudit ? (
        <div className="mt-2 text-xs">
          {audit.isPending ? (
            <Spinner label="Loading history" />
          ) : audit.data?.length ? (
            <ol className="space-y-0.5">
              {audit.data.map((e) => (
                <li key={e.id}>
                  <span className="font-medium">
                    {ACTION_LABELS[e.action.toLowerCase() as SourceAction]}
                  </span>{' '}
                  · {formatDate(e.createdAt)} · {e.reason}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-zinc-500">No changes yet.</p>
          )}
        </div>
      ) : null}
    </li>
  );
}
