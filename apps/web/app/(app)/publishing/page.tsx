'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Badge, Button, Card, Empty, Loading } from '@/components/ui';
import type { PublishJob } from '@/components/workspace/publish';
import { api, fmtDate } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';

/** Phase 12 — all publish jobs across platforms, each with independent status. */
export default function PublishingPage() {
  const toast = useUI((s) => s.toast);
  const jobs = useQuery({
    queryKey: ['publish-jobs-all'],
    queryFn: () => api.get<(PublishJob & { socialAccount: { displayName: string } })[]>('/publish-jobs'),
    refetchInterval: 10_000,
  });
  const act = useMutation({
    mutationFn: (v: { id: string; action: 'retry' | 'cancel' }) => api.post(`/publish-jobs/${v.id}/${v.action}`),
    onSuccess: () => void jobs.refetch(),
    onError: (e) => toast('error', errorText(e)),
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Publishing</h1>
      {jobs.isLoading ? (
        <Loading />
      ) : !jobs.data?.length ? (
        <Empty title="Nothing published yet">Approve a video revision, then publish it from its workspace.</Empty>
      ) : (
        <Card>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="pb-2">Platform</th>
                <th>Title</th>
                <th>Rev</th>
                <th>Status</th>
                <th>When</th>
                <th>Link / error</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {jobs.data.map((j) => (
                <tr key={j.id} className="border-t border-line align-top">
                  <td className="py-2">
                    {j.platform}
                    <p className="text-xs text-muted">{j.socialAccount.displayName}</p>
                  </td>
                  <td className="max-w-xs truncate">{j.title}</td>
                  <td>{j.revision}</td>
                  <td>
                    <Badge>{j.status}</Badge>
                  </td>
                  <td className="text-xs">{fmtDate(j.scheduledAt ?? j.createdAt)}</td>
                  <td className="max-w-xs truncate text-xs">
                    {j.remoteUrl ? (
                      <a className="text-brand hover:underline" href={j.remoteUrl} target="_blank" rel="noreferrer noopener">
                        {j.remoteUrl}
                      </a>
                    ) : (
                      <span className="text-rose-700">{j.lastError}</span>
                    )}
                  </td>
                  <td className="space-x-1 text-right">
                    {j.status === 'FAILED' && (
                      <Button
                        variant="secondary"
                        loading={act.isPending && act.variables?.id === j.id}
                        onClick={() => act.mutate({ id: j.id, action: 'retry' })}
                      >
                        Retry
                      </Button>
                    )}
                    {['PENDING', 'SCHEDULED', 'FAILED'].includes(j.status) && (
                      <Button variant="ghost" disabled={act.isPending && act.variables?.id === j.id} onClick={() => act.mutate({ id: j.id, action: 'cancel' })}>
                        Cancel
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
