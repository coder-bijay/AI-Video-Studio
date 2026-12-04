'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Badge, Button, Card, Empty, Loading, Progress } from '@/components/ui';
import { api, fmtDate, useJob } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import type { Scene, Video } from './types';

interface Asset {
  id: string;
  type: string;
  mimeType: string;
  tags: string[];
  createdAt: string;
}

/** Phases 9–10 — scene timeline, render progress, preview, revisions, exact-revision approval. */
export function VideoPanel({
  scriptVersionId,
  projectId,
  initial,
  onChange,
}: {
  scriptVersionId: string | null;
  projectId: string;
  initial?: { videoId: string; jobId: string } | null;
  onChange: () => void;
}) {
  const toast = useUI((s) => s.toast);
  const list = useQuery({
    queryKey: ['videos', scriptVersionId],
    queryFn: () => api.get<Video[]>(`/script-versions/${scriptVersionId}/videos`),
    enabled: !!scriptVersionId,
    refetchInterval: 5000,
  });
  const [videoId, setVideoId] = useState<string | null>(initial?.videoId ?? null);
  const [job, setJob] = useState<string | null>(initial?.jobId ?? null);
  useEffect(() => {
    if (!videoId && list.data?.[0]) setVideoId(list.data[0].id);
  }, [list.data, videoId]);

  const progress = useJob(job, () => {
    void list.refetch();
    void video.refetch();
    onChange();
  });
  const video = useQuery({ queryKey: ['video', videoId], queryFn: () => api.get<Video>(`/videos/${videoId}`), enabled: !!videoId, refetchInterval: 5000 });
  const preview = useQuery({
    queryKey: ['preview', videoId, video.data?.checksum],
    queryFn: () => api.get<{ url: string }>(`/videos/${videoId}/download`),
    enabled: !!video.data?.checksum && !video.data.mediaPurgedAt,
  });
  const captions = useQuery({
    queryKey: ['captions', videoId, video.data?.checksum],
    queryFn: () => api.get<{ language: string; vtt: string }>(`/videos/${videoId}/captions`),
    enabled: !!video.data?.checksum && !video.data.mediaPurgedAt,
    retry: false,
  });
  // A blob: URL keeps the track same-origin (no storage CORS needed); revoked when it changes.
  const [trackUrl, setTrackUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!captions.data) return setTrackUrl(null);
    const url = URL.createObjectURL(new Blob([captions.data.vtt], { type: 'text/vtt' }));
    setTrackUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [captions.data]);
  const assets = useQuery({ queryKey: ['assets', projectId], queryFn: () => api.get<Asset[]>(`/assets?projectId=${projectId}`) });

  const [edits, setEdits] = useState<Record<number, Partial<Scene>>>({});
  const [notes, setNotes] = useState('');
  useEffect(() => setEdits({}), [videoId]);

  const rerender = useMutation({
    mutationFn: () =>
      api.patch<{ videoId: string; jobId: string }>(`/videos/${videoId}/scenes`, {
        scenes: Object.entries(edits).map(([order, e]) => ({ order: Number(order), ...e })),
      }),
    onSuccess: (r) => {
      setVideoId(r.videoId);
      setJob(r.jobId);
      toast('info', 'Rendering a new revision — it will need its own approval');
    },
    onError: (e) => toast('error', errorText(e)),
  });
  const decide = useMutation({
    mutationFn: (d: 'approve' | 'reject') => api.post(`/videos/${videoId}/revisions/${video.data!.revision}/${d}`, { notes }),
    onSuccess: () => {
      setNotes('');
      void video.refetch();
      onChange();
      toast('success', 'Decision recorded for this exact revision');
    },
    onError: (e) => toast('error', errorText(e)),
  });

  if (!scriptVersionId) return <Empty title="No script version selected">Generate a script and render it first.</Empty>;
  if (list.isLoading) return <Loading />;
  if (!list.data?.length && !job) return <Empty title="No renders yet">Use “Render video” in the Script tab.</Empty>;
  const v = video.data;
  const approval = v?.approvals.find((a) => a.revision === v.revision);

  return (
    <div className="space-y-6">
      <Card title="Revisions">
        <div className="flex flex-wrap gap-2">
          {list.data?.map((r) => (
            <Button key={r.id} variant={r.id === videoId ? 'primary' : 'secondary'} onClick={() => setVideoId(r.id)}>
              Rev {r.revision} · {r.renderStatus.toLowerCase()}
              {r.approvals.some((a) => a.revision === r.revision && a.decision === 'APPROVED') ? ' ✓' : ''}
            </Button>
          ))}
        </div>
        <div className="mt-3">
          <Progress job={progress} />
        </div>
      </Card>

      {v && (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card title={`Revision ${v.revision}`} className="lg:col-span-2" actions={<Badge>{v.renderStatus}</Badge>}>
            {preview.data ? (
              <video
                key={preview.data.url}
                src={preview.data.url}
                controls
                aria-label={`Preview of revision ${v.revision}`}
                className="mx-auto aspect-[9/16] max-h-[560px] rounded-lg bg-black"
              >
                {trackUrl && captions.data && (
                  <track
                    key={trackUrl}
                    kind="captions"
                    src={trackUrl}
                    srcLang={captions.data.language}
                    label={`Captions (${captions.data.language})`}
                    default
                  />
                )}
              </video>
            ) : (
              <div className="flex aspect-[9/16] max-h-[560px] items-center justify-center rounded-lg bg-slate-100 text-sm text-muted">
                {v.mediaPurgedAt
                  ? `Media removed on ${fmtDate(v.mediaPurgedAt)} by the retention policy (unapproved, superseded revision)`
                  : v.renderStatus === 'FAILED'
                    ? 'Render failed'
                    : 'Rendering…'}
              </div>
            )}
            {v.error && <p className="mt-3 text-sm text-rose-700">{v.error}</p>}
            {v.validation.length > 0 && (
              <ul className="mt-2 text-xs text-amber-800">
                {v.validation.map((x, i) => (
                  <li key={i}>
                    ⚠ {x.check}: {x.message}
                  </li>
                ))}
              </ul>
            )}
            <dl className="mt-3 space-y-1 text-xs text-muted">
              <div>Duration: {v.durationSec?.toFixed(1) ?? '—'}s</div>
              <div className="truncate">Checksum: {v.checksum ?? '—'}</div>
              <div>Created: {fmtDate(v.createdAt)}</div>
            </dl>
            {preview.data && (
              <a className="mt-3 inline-block text-sm text-brand hover:underline" href={preview.data.url} download>
                Download MP4
              </a>
            )}

            <div className="mt-5 border-t border-line pt-4">
              <p className="label">Approval</p>
              {approval ? (
                <p className="text-sm">
                  <Badge>{approval.decision}</Badge> {fmtDate(approval.createdAt)} {approval.notes && `— ${approval.notes}`}
                </p>
              ) : v.mediaPurgedAt ? (
                <p className="text-sm text-muted">
                  This revision&apos;s media was removed, so it can no longer be reviewed. Edit a scene to render a new revision.
                </p>
              ) : v.renderStatus === 'READY' ? (
                <div className="space-y-2">
                  <input className="input" aria-label="Review comments" placeholder="Comments" value={notes} onChange={(e) => setNotes(e.target.value)} />
                  <div className="flex gap-2">
                    <Button loading={decide.isPending && decide.variables === 'approve'} onClick={() => decide.mutate('approve')}>
                      Approve revision {v.revision}
                    </Button>
                    <Button variant="danger" loading={decide.isPending && decide.variables === 'reject'} onClick={() => decide.mutate('reject')}>
                      Reject
                    </Button>
                  </div>
                  <p className="text-xs text-muted">Approval binds to this revision and checksum only. Any new render needs a new approval.</p>
                </div>
              ) : (
                <p className="text-sm text-muted">Available once rendering passes validation.</p>
              )}
            </div>
          </Card>

          <Card
            title="Scene timeline"
            className="lg:col-span-3"
            actions={
              Object.keys(edits).length > 0 && (
                <Button loading={rerender.isPending} onClick={() => rerender.mutate()}>
                  Render revision {Math.max(...(list.data?.map((x) => x.revision) ?? [v.revision])) + 1}
                </Button>
              )
            }
          >
            <div className="mb-4 flex h-3 overflow-hidden rounded-full" aria-hidden>
              {v.scenes.map((s, i) => (
                <div key={s.id} style={{ flex: s.durationSec }} className={i % 2 ? 'bg-indigo-300' : 'bg-indigo-500'} title={`Scene ${s.order}`} />
              ))}
            </div>
            <ol className="space-y-3">
              {v.scenes.map((s) => {
                const e = edits[s.order] ?? {};
                const set = (patch: Partial<Scene>) => setEdits({ ...edits, [s.order]: { ...e, ...patch } });
                return (
                  <li key={s.id} className="rounded-lg border border-line p-3 text-sm">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="font-medium">
                        Scene {s.order} · {s.durationSec}s
                      </span>
                      {s.claimIds.length > 0 && <Badge tone="green">VERIFIED CLAIMS</Badge>}
                    </div>
                    <p className="mb-2 text-muted">{s.narration}</p>
                    <div className="grid gap-2 md:grid-cols-3">
                      <select className="input" aria-label="Mode" value={e.mode ?? s.mode} onChange={(x) => set({ mode: x.target.value })}>
                        <option>TEMPLATE_MOTION</option>
                        <option>AI_IMAGE</option>
                        <option>AI_ANIMATION</option>
                        <option>USER_ASSET</option>
                      </select>
                      <input
                        className="input"
                        aria-label="On-screen text"
                        value={e.onScreenText ?? s.onScreenText ?? ''}
                        onChange={(x) => set({ onScreenText: x.target.value })}
                      />
                      <select
                        className="input"
                        aria-label="Asset"
                        value={e.assetId ?? s.assetId ?? ''}
                        onChange={(x) => set({ assetId: x.target.value || null })}
                      >
                        <option value="">No asset</option>
                        {assets.data
                          ?.filter((a) => a.type === 'IMAGE' || a.type === 'VIDEO')
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.type.toLowerCase()} {a.tags.join(', ')} ({a.id.slice(-5)})
                            </option>
                          ))}
                      </select>
                    </div>
                  </li>
                );
              })}
            </ol>
          </Card>
        </div>
      )}
    </div>
  );
}
