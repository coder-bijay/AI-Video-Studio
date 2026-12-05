'use client';
import { PLATFORM_LIMITS } from '@avs/validation';
import type { StructuredScript } from '@avs/shared-types';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, ConfirmDialog, Empty, Field } from '@/components/ui';
import { api, fmtDate } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import type { HashtagSuggestion } from './export';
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
  remoteId: string | null;
  lastError: string | null;
  createdAt: string;
  thumbnailAssetId: string | null;
  thumbnailSetAt: string | null;
  logs: { event: string; createdAt: string; detail?: { reason?: string } | null }[];
}
interface PlatformCaps {
  platform: Account['platform'];
  thumbnail: { supported: boolean; mimeTypes: string[]; maxBytes: number; notes: string[] };
}
interface ImageAsset {
  id: string;
  type: string;
  mimeType: string;
  size: number;
  tags: string[];
  createdAt: string;
}

/** Thumbnail state for one destination, derived from the job and its log. */
function thumbnailState(j: PublishJob): { label: string; tone: 'green' | 'amber' | 'gray'; reason?: string } | null {
  if (!j.thumbnailAssetId) return null;
  if (j.thumbnailSetAt) return { label: 'Thumbnail set', tone: 'green' };
  // Logs are newest first: a failure counts unless a retry was requested after it.
  const latest = j.logs.find((l) => l.event === 'thumbnail_failed' || l.event === 'thumbnail_retry_requested');
  if (latest?.event === 'thumbnail_failed') return { label: 'Thumbnail not applied', tone: 'amber', reason: latest.detail?.reason };
  return { label: 'Thumbnail pending', tone: 'gray' };
}

/** Phase 12 — per-platform metadata, publish now / schedule with explicit confirmation, history. */
export function PublishPanel({ video, script, projectId }: { video: Video | null; script: StructuredScript | null; projectId: string }) {
  const toast = useUI((s) => s.toast);
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api.get<Account[]>('/social-accounts') });
  const jobs = useQuery({
    queryKey: ['publish-jobs', video?.id],
    queryFn: () => api.get<PublishJob[]>(`/publish-jobs?videoId=${video!.id}`),
    enabled: !!video,
    refetchInterval: 10_000,
  });
  const platforms = useQuery({ queryKey: ['platforms'], queryFn: () => api.get<PlatformCaps[]>('/platforms'), staleTime: 5 * 60_000 });
  const images = useQuery({
    queryKey: ['assets', projectId, 'images'],
    queryFn: async () => {
      const [img, thumb] = await Promise.all([
        api.get<ImageAsset[]>(`/assets?projectId=${projectId}&type=IMAGE`),
        api.get<ImageAsset[]>(`/assets?projectId=${projectId}&type=THUMBNAIL`),
      ]);
      return [...thumb, ...img];
    },
  });
  const [accountId, setAccountId] = useState('');
  const [thumbnailId, setThumbnailId] = useState('');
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
  const thumbSpec = account ? platforms.data?.find((p) => p.platform === account.platform)?.thumbnail : undefined;
  const eligible = (images.data ?? []).filter((a) => thumbSpec?.mimeTypes.includes(a.mimeType) && a.size <= thumbSpec.maxBytes);
  const chosen = thumbSpec?.supported ? eligible.find((a) => a.id === thumbnailId) : undefined;
  const preview = useQuery({
    queryKey: ['asset-url', chosen?.id],
    queryFn: () => api.get<{ url: string }>(`/assets/${chosen!.id}/url`),
    enabled: !!chosen,
    staleTime: 5 * 60_000,
  });

  // CC BY / BY-SA stock images in this revision (and the thumbnail) must be credited; the API appends these.
  const credits = useQuery({
    queryKey: ['credits', video?.id, video?.revision, chosen?.id],
    queryFn: () => api.get<{ credits: string[] }>(`/videos/${video!.id}/credits${chosen ? `?thumbnailAssetId=${chosen.id}` : ''}`),
    enabled: !!video,
  });
  const missingCredits = (credits.data?.credits ?? []).filter((c) => !meta.description.includes(c));

  const suggest = useMutation({
    mutationFn: () => api.get<HashtagSuggestion[]>(`/videos/${video!.id}/hashtags?platform=${account!.platform}`),
    onSuccess: ([s]) => {
      if (!s) return;
      setMeta((m) => ({ ...m, hashtags: s.hashtags.join(' ') }));
      toast('info', `${s.hashtags.length} hashtags suggested for ${account!.platform} (at most ${s.recommended})`);
    },
    onError: (e) => toast('error', errorText(e)),
  });

  const publish = useMutation({
    mutationFn: () => {
      const body = {
        platform: account!.platform,
        socialAccountId: account!.id,
        title: meta.title,
        description: meta.description,
        hashtags: meta.hashtags.split(/\s+/).filter(Boolean),
        privacy: meta.privacy,
        ...(chosen ? { thumbnailAssetId: chosen.id } : {}),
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
    mutationFn: (v: { id: string; action: 'retry' | 'cancel' | 'thumbnail/retry' }) => api.post(`/publish-jobs/${v.id}/${v.action}`),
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
            {missingCredits.length > 0 && (
              <div className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900" aria-live="polite">
                <p className="font-medium">These image credits will be added to the description (their licence requires it):</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {missingCredits.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
            )}
            <Field label={`Hashtags (space separated${limits ? `, max ${limits.hashtags}` : ''})`}>
              <div className="flex gap-2">
                <input className="input" value={meta.hashtags} onChange={(e) => setMeta({ ...meta, hashtags: e.target.value })} />
                <Button type="button" variant="secondary" disabled={!account} loading={suggest.isPending} onClick={() => suggest.mutate()}>
                  Suggest
                </Button>
              </div>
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
            {account && thumbSpec && (
              <Field label="Thumbnail">
                {!thumbSpec.supported ? (
                  <p className="text-sm text-muted">{account.platform} does not accept custom thumbnails through its API; it picks a frame from the video.</p>
                ) : images.isLoading ? (
                  <p className="text-sm text-muted">Loading images…</p>
                ) : (
                  <div className="space-y-2">
                    <select className="input" aria-label="Thumbnail" value={thumbnailId} onChange={(e) => setThumbnailId(e.target.value)}>
                      <option value="">Platform default (a frame from the video)</option>
                      {eligible.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.tags.length ? a.tags.join(', ') : a.mimeType.replace('image/', '').toUpperCase()} · {Math.round(a.size / 1024)} KB ·{' '}
                          {fmtDate(a.createdAt)}
                        </option>
                      ))}
                    </select>
                    {!eligible.length && (
                      <p className="text-xs text-muted">
                        No eligible images in this project. Upload a {thumbSpec.mimeTypes.map((m) => m.replace('image/', '').toUpperCase()).join(' or ')} up to{' '}
                        {Math.round(thumbSpec.maxBytes / 1024 / 1024)} MB in the Media library.
                      </p>
                    )}
                    {chosen && preview.data && <img src={preview.data.url} alt="Selected thumbnail" className="max-h-40 rounded-lg border border-line" />}
                    {thumbSpec.notes.length > 0 && <p className="text-xs text-muted">{thumbSpec.notes.join(' · ')}</p>}
                  </div>
                )}
              </Field>
            )}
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
                {(() => {
                  const t = thumbnailState(j);
                  if (!t) return null;
                  return (
                    <div className="mt-1 space-y-1">
                      <Badge tone={t.tone}>{t.label}</Badge>
                      {t.reason && <p className="text-xs text-amber-800">{t.reason}</p>}
                    </div>
                  );
                })()}
                <p className="mt-1 text-xs text-muted">{j.logs.map((l) => l.event).join(' → ')}</p>
                <div className="mt-2 flex gap-2">
                  {j.status === 'FAILED' && (
                    <Button variant="secondary" onClick={() => act.mutate({ id: j.id, action: 'retry' })}>
                      Retry
                    </Button>
                  )}
                  {thumbnailState(j)?.tone === 'amber' && j.remoteId && ['PUBLISHED', 'SCHEDULED'].includes(j.status) && (
                    <Button variant="secondary" onClick={() => act.mutate({ id: j.id, action: 'thumbnail/retry' })}>
                      Retry thumbnail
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
          as <b>{meta.privacy}</b>
          {chosen ? ' with your custom thumbnail' : ''}.
        </p>
        <p className="mt-2">
          Checksum: <code className="text-xs">{video.checksum?.slice(0, 16)}…</code>
        </p>
      </ConfirmDialog>
    </div>
  );
}
