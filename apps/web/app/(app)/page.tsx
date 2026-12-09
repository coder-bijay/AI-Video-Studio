'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Icon } from '@/components/icons';
import { Badge, Card, ErrorBox, Loading } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { contentHref, nextAction, stage } from '@/lib/flow';

interface Dashboard {
  projects: { id: string; name: string; category: string; _count: { contentItems: number } }[];
  recentItems: { id: string; topic: string | null; prompt: string; status: string; project: { name: string } }[];
  pending: { verification: number; approval: number };
  stages: Record<string, number>;
  jobs: Record<string, number>;
  failedJobs: { id: string; type: string; error: string | null; updatedAt: string }[];
  publishing: Record<string, number>;
  usage30d: { costUsd: number; events: number };
}
interface Notice {
  kind: string;
  at: string;
  text: string;
  link: string;
}
interface QueueInfo {
  name: string;
  counts: Record<string, number>;
}

const STEPS = ['Idea', 'Facts', 'Script', 'Voice', 'Video', 'Review', 'Share'];

export default function HomePage() {
  const d = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<Dashboard>('/dashboard'), refetchInterval: 15_000 });
  const n = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<Notice[]>('/notifications'), refetchInterval: 30_000 });
  const q = useQuery({ queryKey: ['queues'], queryFn: () => api.get<QueueInfo[]>('/ops/queues'), refetchInterval: 15_000, retry: false });

  if (d.isLoading) return <Loading />;
  if (d.error) return <ErrorBox error={d.error} />;
  const data = d.data!;
  const count = (st: string) => data.stages[st] ?? 0;
  const totalVideos = Object.values(data.stages).reduce((a, b) => a + b, 0);
  const working = (data.jobs.RUNNING ?? 0) + (data.jobs.QUEUED ?? 0);
  const published = data.publishing.PUBLISHED ?? 0;
  const attention = data.failedJobs.length > 0;

  const stats = [
    { label: 'Videos', value: totalVideos, href: '/library' },
    { label: 'Facts to check', value: count('VERIFYING'), href: '/library?status=VERIFYING', hot: count('VERIFYING') > 0 },
    { label: 'Need your review', value: count('IN_REVIEW'), href: '/library?status=IN_REVIEW', hot: count('IN_REVIEW') > 0 },
    { label: 'Ready to export', value: count('APPROVED'), href: '/library?status=APPROVED' },
    { label: 'Posts sent', value: published, href: '/publishing' },
  ];

  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-600 via-indigo-600 to-violet-600 p-6 text-white shadow-md sm:p-8">
        <h1 className="text-2xl font-semibold sm:text-3xl">What should your next video be about?</h1>
        <p className="mt-2 max-w-2xl text-sm text-white/85">
          Type a topic and pick a length. The studio writes it, checks the facts, adds a voice and your photos, and renders a short vertical video. You approve
          it before anything is exported or posted.
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link
            href="/create"
            className="inline-flex items-center gap-1.5 rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-indigo-700 shadow-sm hover:bg-indigo-50"
          >
            <Icon name="plus" /> New video
          </Link>
          <Link href="/library" className="rounded-lg px-4 py-2.5 text-sm font-medium text-white ring-1 ring-white/50 hover:bg-white/10">
            My videos
          </Link>
        </div>
        <ol className="mt-6 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-white/80" aria-label="How it works">
          {STEPS.map((s, i) => (
            <li key={s} className="flex items-center gap-1.5">
              <span className="rounded-full bg-white/15 px-2 py-0.5">
                {i + 1}. {s}
              </span>
              {i < STEPS.length - 1 && <span aria-hidden="true">→</span>}
            </li>
          ))}
        </ol>
      </section>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map((s) => (
          <Link
            key={s.label}
            href={s.href}
            className={`rounded-xl border bg-white p-4 transition hover:shadow-sm ${s.hot ? 'border-amber-300 bg-amber-50/60' : 'border-line'}`}
          >
            <p className="text-xs text-muted">{s.label}</p>
            <p className="mt-1 text-2xl font-semibold">{s.value}</p>
          </Link>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card
          title="Continue where you left off"
          className="lg:col-span-2"
          actions={
            <Link className="text-sm text-brand hover:underline" href="/library">
              All videos →
            </Link>
          }
        >
          {data.recentItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line px-6 py-10 text-center">
              <p className="font-medium">No videos yet</p>
              <p className="mt-1 text-sm text-muted">Your first one takes about two minutes.</p>
              <Link
                href="/create"
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
              >
                <Icon name="plus" /> Make my first video
              </Link>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {data.recentItems.map((i) => {
                const st = stage(i.status);
                return (
                  <li key={i.id} className="flex items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <Link href={`/content/${i.id}`} className="block truncate text-sm font-medium hover:text-brand">
                        {i.topic ?? i.prompt}
                      </Link>
                      <p className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                        <span className="truncate">{i.project.name}</span>
                        <Badge tone={st.tone}>{st.label}</Badge>
                      </p>
                    </div>
                    <Link
                      href={contentHref(i.id, i.status)}
                      className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-ink hover:border-brand hover:text-brand"
                    >
                      {nextAction(i.status).cta} →
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Updates">
          {!n.data?.length ? (
            <p className="text-sm text-muted">Nothing new. You will see finished renders and posts here.</p>
          ) : (
            <ul className="space-y-3">
              {n.data.slice(0, 8).map((x, i) => (
                <li key={i} className="text-sm">
                  <Link href={x.link} className="hover:text-brand hover:underline">
                    {x.text}
                  </Link>
                  <p className="text-xs text-muted">{fmtDate(x.at)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <details className="group rounded-xl border border-line bg-white" open={attention}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-sm">
          <span className="font-medium">
            System status{' '}
            <span className="font-normal text-muted">
              · {working ? `${working} task${working === 1 ? '' : 's'} running` : 'idle'} · AI cost last 30 days ${data.usage30d.costUsd.toFixed(2)}
            </span>
          </span>
          <span className="flex items-center gap-2">
            {attention && <Badge tone="red">{`${data.failedJobs.length} failed`}</Badge>}
            <span className="text-muted transition group-open:rotate-180" aria-hidden="true">
              ▾
            </span>
          </span>
        </summary>
        <div className="grid gap-6 border-t border-line p-5 lg:grid-cols-2">
          <div>
            <h3 className="mb-2 text-sm font-semibold">Failed tasks</h3>
            {data.failedJobs.length === 0 ? (
              <p className="text-sm text-muted">No failures.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {data.failedJobs.map((j) => (
                  <li key={j.id} className="rounded-lg bg-rose-50 px-3 py-2">
                    <span className="font-medium">{j.type.toLowerCase().replaceAll('_', ' ')}</span>: {j.error ?? 'Unknown error'}
                    <span className="block text-xs text-muted">{fmtDate(j.updatedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold">Background queues</h3>
            {q.error ? (
              <p className="text-sm text-muted">Queue numbers are unavailable (is Redis running?).</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted">
                    <th className="font-medium">Queue</th>
                    <th className="font-medium">Waiting</th>
                    <th className="font-medium">Active</th>
                    <th className="font-medium">Delayed</th>
                    <th className="font-medium">Failed</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data?.map((x) => (
                    <tr key={x.name} className="border-t border-line">
                      <td className="py-1.5 capitalize">{x.name}</td>
                      <td>{x.counts.waiting}</td>
                      <td>{x.counts.active}</td>
                      <td>{x.counts.delayed}</td>
                      <td>{x.counts.failed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}
