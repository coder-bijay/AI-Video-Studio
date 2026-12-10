'use client';

import { ApiError } from '@uvs/api-client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorState, LoadingState } from '@/components/ui/states';
import {
  type DeadLetter,
  type Metrics,
  secs,
  type Usage,
  usd,
  useDeadLetters,
  useDiscardDeadLetter,
  useMetrics,
  useRetryDeadLetter,
  useUsage,
} from './api';

const card =
  'rounded-2xl border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgb(16_13_34/0.04)] p-4 dark:border-zinc-800 dark:bg-zinc-900';
const th = 'px-2 py-1.5 text-left text-xs font-medium text-zinc-500';
const td = 'px-2 py-1.5 tabular-nums';
const QUEUE_LABEL: Record<string, string> = {
  content: 'Content (chat, research, scripts)',
  verification: 'Verification',
  video: 'Video (media, reference analysis)',
  render: 'Render',
  publishing: 'Publishing',
};
const KIND_LABEL: Record<string, string> = {
  LLM: 'Language model',
  VOICE: 'Voice',
  IMAGE: 'Images',
  MOTION: 'AI animation',
  RENDER: 'Rendering',
  PUBLISH: 'Uploads',
};
const fmt = (n: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(n);

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="space-y-3">
      <h2 id={`${id}-h`} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Operations (P13): queue depth, jobs, renders, dead letters, and usage with estimated cost. */
export function Operations() {
  const [days, setDays] = useState(7);
  const metrics = useMetrics(days);
  const usage = useUsage(days);
  return (
    <div className="space-y-10">
      <label className="flex items-center gap-2 text-sm">
        <span className="font-medium">Period</span>
        <select
          className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 dark:border-zinc-700 dark:bg-zinc-900"
          value={days}
          onChange={(e) => {
            setDays(Number(e.target.value));
          }}
        >
          <option value={1}>Last 24 hours</option>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </label>
      {metrics.isPending ? (
        <LoadingState label="Loading metrics" />
      ) : metrics.isError ? (
        <ErrorState message="Could not load metrics." onRetry={() => void metrics.refetch()} />
      ) : (
        <MetricsView m={metrics.data} />
      )}
      <DeadLetters />
      <Section id="usage" title="Usage and estimated cost">
        {usage.isPending ? (
          <LoadingState label="Loading usage" />
        ) : usage.isError ? (
          <ErrorState message="Could not load usage." onRetry={() => void usage.refetch()} />
        ) : (
          <UsageView u={usage.data} />
        )}
      </Section>
    </div>
  );
}

function MetricsView({ m }: { m: Metrics }) {
  return (
    <>
      <Section id="queues" title="Queues">
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Queue</th>
                <th className={th}>Waiting</th>
                <th className={th}>Running</th>
                <th className={th}>Delayed</th>
                <th className={th}>Failed attempts</th>
                <th className={th}>Dead letters</th>
              </tr>
            </thead>
            <tbody>
              {m.queues.map((q) => (
                <tr key={q.queue} className="border-t border-zinc-100 dark:border-zinc-800">
                  <td className="px-2 py-1.5">{QUEUE_LABEL[q.queue] ?? q.queue}</td>
                  {q.counts ? (
                    <>
                      <td className={td}>{q.counts.waiting}</td>
                      <td className={td}>{q.counts.active}</td>
                      <td className={td}>{q.counts.delayed}</td>
                      <td className={td}>{q.counts.failed}</td>
                      <td
                        className={`${td} ${q.counts.deadLetters ? 'font-semibold text-red-700 dark:text-red-300' : ''}`}
                      >
                        {q.counts.deadLetters}
                      </td>
                    </>
                  ) : (
                    <td colSpan={5} className="px-2 py-1.5 text-red-700 dark:text-red-300">
                      Queue unreachable: background work is paused until Redis is back.
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-zinc-500">
            Counts are for the whole system; jobs, renders and usage below are yours.
          </p>
        </div>
      </Section>

      <Section id="jobs" title="Background jobs">
        {m.jobs.length ? (
          <div className={`${card} overflow-x-auto`}>
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Job</th>
                  <th className={th}>Total</th>
                  <th className={th}>Succeeded</th>
                  <th className={th}>Failed</th>
                  <th className={th}>Active</th>
                  <th className={th}>Average</th>
                  <th className={th}>95th percentile</th>
                </tr>
              </thead>
              <tbody>
                {m.jobs.map((j) => (
                  <tr key={j.type} className="border-t border-zinc-100 dark:border-zinc-800">
                    <td className="px-2 py-1.5">{j.label}</td>
                    <td className={td}>{j.total}</td>
                    <td className={td}>{j.succeeded}</td>
                    <td className={`${td} ${j.failed ? 'text-red-700 dark:text-red-300' : ''}`}>
                      {j.failed}
                    </td>
                    <td className={td}>{j.active}</td>
                    <td className={td}>{secs(j.avgSec)}</td>
                    <td className={td}>{secs(j.p95Sec)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {m.providerFailures.length ? (
              <p className="mt-2 text-xs text-zinc-500">
                Failures by provider:{' '}
                {m.providerFailures.map((p) => `${p.provider} ${String(p.failed)}`).join(', ')}
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-zinc-500">No jobs in this period.</p>
        )}
      </Section>

      <Section id="renders" title="Renders and publishing">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['Renders', `${String(m.renders.ready)} ready of ${String(m.renders.total)}`],
            ['Failed renders', String(m.renders.failed)],
            [
              'Render time',
              `${secs(m.renders.avgRenderSec)} avg · ${secs(m.renders.p95RenderSec)} p95`,
            ],
            ['Average video length', secs(m.renders.avgVideoSec)],
          ].map(([k, v]) => (
            <div key={k} className={card}>
              <dt className="text-sm text-zinc-500">{k}</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
        {m.publishing.length ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Posts:{' '}
            {m.publishing
              .map(
                (p) => `${p.platform.toLowerCase()} ${p.status.toLowerCase()} ${String(p.count)}`,
              )
              .join(' · ')}
          </p>
        ) : null}
      </Section>
    </>
  );
}

function DeadLetters() {
  const letters = useDeadLetters();
  const retry = useRetryDeadLetter();
  const discard = useDiscardDeadLetter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const onError = (e: unknown) => {
    setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Something went wrong' });
  };
  const act = (d: DeadLetter, kind: 'retry' | 'discard') => {
    setMsg(null);
    if (kind === 'retry')
      retry.mutate(d, {
        onSuccess: () => {
          setMsg({ ok: true, text: `${d.label} was queued again.` });
        },
        onError,
      });
    else if (window.confirm('Remove this dead letter? The job stays failed.'))
      discard.mutate(d, { onError });
  };
  return (
    <Section id="dead-letters" title="Dead letters">
      <p className="text-sm text-zinc-500">
        Jobs that used up their automatic retries. Fix the cause (for example a provider key or
        quota), then retry. Posts are retried from the Publishing page instead.
      </p>
      {msg ? (
        <p
          role={msg.ok ? 'status' : 'alert'}
          className={
            msg.ok
              ? 'text-sm text-emerald-700 dark:text-emerald-300'
              : 'text-sm text-red-700 dark:text-red-300'
          }
        >
          {msg.text}
        </p>
      ) : null}
      {letters.isPending ? (
        <LoadingState />
      ) : letters.isError ? (
        <ErrorState message="Could not load dead letters." onRetry={() => void letters.refetch()} />
      ) : !letters.data.length ? (
        <p className="text-sm text-zinc-500">None. Everything that failed was handled.</p>
      ) : (
        <ul className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {letters.data.map((d) => (
            <li
              key={`${d.queue}-${d.id}`}
              className="flex flex-wrap items-center gap-3 p-3 text-sm"
            >
              <span className="font-medium">{d.label}</span>
              <span className="text-xs text-zinc-500">
                {new Intl.DateTimeFormat(undefined, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }).format(new Date(d.at))}
              </span>
              <span className="basis-full text-red-700 dark:text-red-300">{d.failedReason}</span>
              <span className="text-xs text-zinc-500">Reference {d.correlationId.slice(0, 8)}</span>
              <span className="ml-auto flex gap-2">
                {d.queue === 'publishing' ? null : (
                  <Button
                    variant="secondary"
                    disabled={retry.isPending}
                    onClick={() => {
                      act(d, 'retry');
                    }}
                  >
                    Retry
                  </Button>
                )}
                <Button
                  variant="ghost"
                  disabled={discard.isPending}
                  onClick={() => {
                    act(d, 'discard');
                  }}
                >
                  Remove
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/**
 * Events per day as a single-series bar chart: one hue, thin bars with 2px gaps, rounded tops on
 * the baseline, a hover tooltip per bar, and the same numbers in a table.
 */
function DailyBars({ data }: { data: Usage['byDay'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.events));
  const H = 120;
  const label = (iso: string) =>
    new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
      new Date(`${iso}T00:00:00Z`),
    );
  const h = hover === null ? null : data[hover];
  return (
    <figure className={card}>
      <figcaption className="mb-2 text-sm font-medium">Provider calls per day</figcaption>
      <div className="relative">
        <div
          className="flex h-[120px] items-end gap-[2px] border-b border-zinc-300 dark:border-zinc-700"
          role="img"
          aria-label={`Provider calls per day, highest ${String(max)}`}
        >
          {data.map((d, i) => (
            <div
              key={d.date}
              className="flex h-full min-w-0 flex-1 cursor-default items-end"
              onMouseEnter={() => {
                setHover(i);
              }}
              onMouseLeave={() => {
                setHover(null);
              }}
            >
              <div
                className={`w-full rounded-t ${hover === i ? 'bg-indigo-700 dark:bg-indigo-300' : 'bg-indigo-500 dark:bg-indigo-400'}`}
                style={{
                  height: d.events ? `${String(Math.max(2, (d.events / max) * H))}px` : '0px',
                }}
              />
            </div>
          ))}
        </div>
        {h ? (
          <div className="pointer-events-none absolute -top-2 right-0 rounded border border-zinc-200 bg-white px-2 py-1 text-xs shadow dark:border-zinc-700 dark:bg-zinc-950">
            <span className="font-medium">{label(h.date)}</span> · {h.events} calls ·{' '}
            {usd(h.costUsd)}
          </div>
        ) : null}
        <div className="mt-1 flex justify-between text-xs text-zinc-500">
          <span>{data[0] ? label(data[0].date) : ''}</span>
          <span>{data.at(-1) ? label(data.at(-1)?.date ?? '') : ''}</span>
        </div>
      </div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-xs text-zinc-500">Show as table</summary>
        <table className="mt-2 w-full">
          <thead>
            <tr>
              <th className={th}>Day</th>
              <th className={th}>Calls</th>
              <th className={th}>Estimated cost</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.date}>
                <td className="px-2 py-1">{label(d.date)}</td>
                <td className={td}>{d.events}</td>
                <td className={td}>{usd(d.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

function UsageView({ u }: { u: Usage }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-6">
        <div>
          <p className="text-sm text-zinc-500">Estimated cost</p>
          <p className="text-3xl font-semibold tabular-nums">{usd(u.totalCostUsd)}</p>
        </div>
        {u.byKind.map((k) => (
          <div key={`${k.kind}-${k.unit}`}>
            <p className="text-sm text-zinc-500">{KIND_LABEL[k.kind] ?? k.kind}</p>
            <p className="text-lg font-semibold tabular-nums">
              {fmt(k.quantity)} <span className="text-sm font-normal text-zinc-500">{k.unit}</span>
            </p>
          </div>
        ))}
      </div>
      <p className="text-xs text-zinc-500">
        Costs are estimates from list prices; your provider bills are the source of truth. Cached
        results (reused narration, images and clips) cost nothing and are not counted.
      </p>
      {u.byDay.some((d) => d.events) ? <DailyBars data={u.byDay} /> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className={`${card} overflow-x-auto`}>
          <h3 className="mb-2 text-sm font-medium">By project</h3>
          {u.byProject.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Project</th>
                  <th className={th}>Calls</th>
                  <th className={th}>Estimated cost</th>
                </tr>
              </thead>
              <tbody>
                {u.byProject.map((p) => (
                  <tr
                    key={p.projectId ?? 'none'}
                    className="border-t border-zinc-100 dark:border-zinc-800"
                  >
                    <td className="px-2 py-1.5">{p.name}</td>
                    <td className={td}>{p.events}</td>
                    <td className={td}>{usd(p.costUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-zinc-500">No usage in this period.</p>
          )}
        </div>
        <div className={`${card} overflow-x-auto`}>
          <h3 className="mb-2 text-sm font-medium">By provider</h3>
          {u.byProvider.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Provider</th>
                  <th className={th}>Use</th>
                  <th className={th}>Amount</th>
                  <th className={th}>Estimated cost</th>
                </tr>
              </thead>
              <tbody>
                {u.byProvider.map((p) => (
                  <tr
                    key={`${p.provider}-${p.model ?? ''}-${p.kind}`}
                    className="border-t border-zinc-100 dark:border-zinc-800"
                  >
                    <td className="px-2 py-1.5">
                      {p.provider}
                      {p.model ? <span className="text-xs text-zinc-500"> · {p.model}</span> : null}
                    </td>
                    <td className="px-2 py-1.5">{KIND_LABEL[p.kind] ?? p.kind}</td>
                    <td className={td}>{fmt(p.quantity)}</td>
                    <td className={td}>{usd(p.costUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-zinc-500">No usage in this period.</p>
          )}
        </div>
      </div>
    </div>
  );
}
