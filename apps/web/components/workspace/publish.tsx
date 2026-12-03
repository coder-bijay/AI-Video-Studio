'use client';
import { PLATFORM_LIMITS } from '@avs/validation';
import type { StructuredScript } from '@avs/shared-types';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, ConfirmDialog, Empty, Field } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import type { Video } from './types';

interface Account {
  id: string;
  platform: 'YOUTUBE' | 'INSTAGRAM' | 'TIKTOK';
  displayName: string;
  status: string;
}
export interface PublishJob {
  id: string;
  platform: string;
  revision: number;
  status: string;
  title: string;
  scheduledAt: string | null;
  remoteUrl: string | null;
  lastError: string | null;
  createdAt: string;
  logs: { event: string; createdAt: string }[];
}

/** Phase 12 — per-platform metadata, publish now / schedule with explicit confirmation, history. */
export function PublishPanel({ video, script }: { video: Video | null; script: StructuredScript | null }) {
  const toast = useUI((s) => s.toast);
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api.get<Account[]>('/social-accounts') });
  const jobs = useQuery({
    queryKey: ['publish-jobs', video?.id],
    queryFn: () => api.get<PublishJob[]>(`/publish-jobs?videoId=${video!.id}`),
    enabled: !!video,
    refetchInterval: 10_000,
  });
  const [accountId, setAccountId] = useState('');
  const [meta, setMeta] = useState({
    title: script?.title ?? '',
    description: script?.metadata.description ?? '',
    hashtags: script?.metadata.hashtags.join(' ') ?? '',
    privacy: 'private',
    scheduledAt: '',
  });
  const [confirm, setConfirm] = useState(false);

  const account = accounts.data?.find((a) => a.id === accountId);
  const approved = video?.approvals.some((a) => a.revision === video.revision && a.decision === 'APPROVED' && a.checksum === video.checksum);
  const limits = account ? PLATFORM_LIMITS[account.platform] : null;

  const publish = useMutation({
    mutationFn: () => {
      const body = {
        platform: account!.platform,
        socialAccountId: account!.id,
        title: meta.title,
        description: meta.description,
        hashtags: meta.hashtags.split(/\s+/).filter(Boolean),
        privacy: meta.privacy,
        confirm: true,
        ...(meta.scheduledAt ? { scheduledAt: new Date(meta.scheduledAt).toISOString() } : {}),
      };
      return api.post(`/videos/${video!.id}/${meta.scheduledAt ? 'schedule' : 'publish'}`, body);
    },
    onSuccess: () => {
      setConfirm(false);
      toast('success', 'Publish request accepted');
      void jobs.refetch();
    },
    onError: (e) => {
      setConfirm(false);
      toast('error', errorText(e));
    },
  });
  const act = useMutation({
    mutationFn: (v: { id: string; action: 'retry' | 'cancel' }) => api.post(`/publish-jobs/${v.id}/${v.action}`),
    onSuccess: () => void jobs.refetch(),
    onError: (e) => toast('error', errorText(e)),
  });

  if (!video) return <Empty title="Nothing to publish">Render and approve a video revision first.</Empty>;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title={`Publish revision ${video.revision}`}>
        {!approved ? (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            Revision {video.revision} is not approved. Approve it in the Video tab — publishing only accepts the exact approved revision.
          </p>
        ) : !accounts.data?.length ? (
          <Empty title="No connected accounts">Connect YouTube, Instagram or TikTok under Integrations.</Empty>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              setConfirm(true);
            }}
          >
            <Field label="Destination">
              <select className="input" required value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">Select account…</option>
                {accounts.data
                  .filter((a) => a.status === 'CONNECTED')
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.platform} — {a.displayName}
                    </option>
                  ))}
              </select>
            </Field>
            {limits?.title !== 0 && (
              <Field label={`Title (${meta.title.length}/${limits?.title ?? 100})`}>
                <input className="input" value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} />
              </Field>
            )}
            <Field label={`Description / caption (${meta.description.length}/${limits?.description ?? 5000})`}>
              <textarea className="input min-h-20" value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} />
            </Field>
            <Field label="Hashtags (space separated)">
              <input className="input" value={meta.hashtags} onChange={(e) => setMeta({ ...meta, hashtags: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Privacy">
                <select className="input" value={meta.privacy} onChange={(e) => setMeta({ ...meta, privacy: e.target.value })}>
                  <option>private</option>
                  <option>unlisted</option>
                  <option>public</option>
                </select>
              </Field>
              <Field label={`Schedule (${Intl.DateTimeFormat().resolvedOptions().timeZone})`}>
                <input className="input" type="datetime-local" value={meta.scheduledAt} onChange={(e) => setMeta({ ...meta, scheduledAt: e.target.value })} />
              </Field>
            </div>
            <Button type="submit" disabled={!account}>
              {meta.scheduledAt ? 'Schedule…' : 'Publish now…'}
            </Button>
          </form>
        )}
      </Card>

      <Card title="Destinations & history">
        {!jobs.data?.length ? (
          <p className="text-sm text-muted">No publish requests for this revision yet.</p>
        ) : (
          <ul className="space-y-3">
            {jobs.data.map((j) => (
              <li key={j.id} className="rounded-lg border border-line p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">
                    {j.platform} · rev {j.revision}
                  </span>
                  <Badge>{j.status}</Badge>
                </div>
                <p className="text-xs text-muted">
                  {j.title} · {j.scheduledAt ? `scheduled ${fmtDate(j.scheduledAt)}` : fmtDate(j.createdAt)}
                </p>
                {j.remoteUrl && (
                  <a className="text-xs text-brand hover:underline" href={j.remoteUrl} target="_blank" rel="noreferrer noopener">
                    {j.remoteUrl}
                  </a>
                )}
                {j.lastError && <p className="text-xs text-rose-700">{j.lastError}</p>}
                <p className="mt-1 text-xs text-muted">{j.logs.map((l) => l.event).join(' → ')}</p>
                <div className="mt-2 flex gap-2">
                  {j.status === 'FAILED' && (
                    <Button variant="secondary" onClick={() => act.mutate({ id: j.id, action: 'retry' })}>
                      Retry
                    </Button>
                  )}
                  {['PENDING', 'SCHEDULED', 'FAILED'].includes(j.status) && (
                    <Button variant="ghost" onClick={() => act.mutate({ id: j.id, action: 'cancel' })}>
                      Cancel
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <ConfirmDialog
        open={confirm}
        title="Confirm publish"
        confirmLabel={meta.scheduledAt ? 'Schedule' : 'Publish'}
        loading={publish.isPending}
        onClose={() => setConfirm(false)}
        onConfirm={() => publish.mutate()}
      >
        <p>
          This will {meta.scheduledAt ? `schedule for ${new Date(meta.scheduledAt).toLocaleString()}` : 'publish now'} revision <b>{video.revision}</b> to{' '}
          <b>
            {account?.platform} — {account?.displayName}
          </b>{' '}
          as <b>{meta.privacy}</b>.
        </p>
        <p className="mt-2">
          Checksum: <code className="text-xs">{video.checksum?.slice(0, 16)}…</code>
        </p>
      </ConfirmDialog>
    </div>
  );
}
