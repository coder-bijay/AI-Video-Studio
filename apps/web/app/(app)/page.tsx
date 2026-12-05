'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Badge, Card, Empty, ErrorBox, Loading } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { stage } from '@/lib/flow';

interface Dashboard {
  projects: { id: string; name: string; category: string; _count: { contentItems: number } }[];
  recentItems: { id: string; topic: string | null; prompt: string; status: string; project: { name: string } }[];
  pending: { verification: number; approval: number };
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

export default function DashboardPage() {
  const d = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<Dashboard>('/dashboard'), refetchInterval: 15_000 });
  const n = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<Notice[]>('/notifications'), refetchInterval: 30_000 });
  const q = useQuery({ queryKey: ['queues'], queryFn: () => api.get<QueueInfo[]>('/ops/queues'), refetchInterval: 15_000, retry: false });

  if (d.isLoading) return <Loading />;
  if (d.error) return <ErrorBox error={d.error} />;
  const data = d.data!;

  const stats = [
    { label: 'Claims awaiting review', value: data.pending.verification },
    { label: 'Videos awaiting approval', value: data.pending.approval },
    { label: 'Jobs running', value: (data.jobs.RUNNING ?? 0) + (data.jobs.QUEUED ?? 0) },
    { label: 'Provider cost (30d)', value: `$${data.usage30d.costUsd.toFixed(2)}` },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 p-6 text-white shadow">
        <div>
          <h1 className="text-2xl font-semibold">Make a video about anything</h1>
          <p className="mt-1 text-sm text-white/85">Idea → fact-check → script → voice → video → review → export or post. You approve every step.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/create" className="rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-50">
            + New video
          </Link>
          <Link href="/library" className="rounded-lg px-4 py-2.5 text-sm font-medium text-white ring-1 ring-white/50 hover:bg-white/10">
            My videos
          </Link>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl border border-line bg-white p-4">
            <p className="text-xs text-muted">{s.label}</p>
            <p className="mt-1 text-2xl font-semibold">{s.value}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card
          title="Continue where you left off"
          className="lg:col-span-2"
          actions={
            <Link className="text-sm text-brand" href="/library">
              All videos →
            </Link>
          }
        >
          {data.recentItems.length === 0 ? (
            <Empty title="No videos yet">Click “New video” and describe any topic.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {data.recentItems.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 py-2.5">
                  <Link href={`/content/${i.id}`} className="min-w-0">
                    <p className="truncate text-sm font-medium">{i.topic ?? i.prompt}</p>
                    <p className="text-xs text-muted">{i.project.name}</p>
                  </Link>
                  <Badge tone={stage(i.status).tone}>{stage(i.status).label}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Notifications">
          {!n.data?.length ? (
            <p className="text-sm text-muted">Nothing new.</p>
          ) : (
            <ul className="space-y-3">
              {n.data.slice(0, 8).map((x, i) => (
                <li key={i} className="text-sm">
                  <Link href={x.link} className="hover:underline">
                    {x.text}
                  </Link>
                  <p className="text-xs text-muted">{fmtDate(x.at)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Failed jobs">
          {data.failedJobs.length === 0 ? (
            <p className="text-sm text-muted">No failures. 🎉</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {data.failedJobs.map((j) => (
                <li key={j.id} className="rounded-lg bg-rose-50 px-3 py-2">
                  <span className="font-medium">{j.type}</span> — {j.error ?? 'Unknown error'}
                  <span className="block text-xs text-muted">{fmtDate(j.updatedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Queues">
          {q.error ? (
            <p className="text-sm text-muted">Queue metrics unavailable (is Redis running?).</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th>Queue</th>
                  <th>Waiting</th>
                  <th>Active</th>
                  <th>Delayed</th>
                  <th>Failed</th>
                </tr>
              </thead>
              <tbody>
                {q.data?.map((x) => (
                  <tr key={x.name} className="border-t border-line">
                    <td className="py-1.5">{x.name}</td>
                    <td>{x.counts.waiting}</td>
                    <td>{x.counts.active}</td>
                    <td>{x.counts.delayed}</td>
                    <td>{x.counts.failed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="mt-3 text-xs text-muted">
            Publishing:{' '}
            {Object.entries(data.publishing)
              .map(([k, v]) => `${k.toLowerCase()} ${v}`)
              .join(' · ') || 'none yet'}
          </p>
        </Card>
      </div>
    </div>
  );
}
