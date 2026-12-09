'use client';
import { EXTRA_FORMATS, type ExtraFormatId } from '@avs/shared-types';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Badge, Button, Card, Empty, Loading, Progress } from '@/components/ui';
import { api, fmtDate, useJob } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import { RevisionChoice, type RenderTarget } from './revision-choice';
import { SceneEditor, type SceneEdits } from './scene-editor';
import type { Video } from './types';

/** Phases 9–10 — scene timeline, render progress, preview, revisions, exact-revision approval. */
export function VideoPanel({
  scriptVersionId,
  projectId,
  initial,
  onChange,
  topic = '',
}: {
  scriptVersionId: string | null;
  projectId: string;
  /** The video's topic: a hint for matching photos to scenes. */
  topic?: string;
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
    queryFn: () => api.get<{ url: string; downloadUrl?: string; filename?: string }>(`/videos/${videoId}/download`),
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

  const [notes, setNotes] = useState('');
  const [pendingEdits, setPendingEdits] = useState<SceneEdits | null>(null);
  const [showOlder, setShowOlder] = useState(false);

  const rerender = useMutation({
    mutationFn: ({ edits, target }: { edits: SceneEdits; target: RenderTarget }) =>
      api.patch<{ videoId: string; jobId: string; sameRevision?: boolean }>(`/videos/${videoId}/scenes`, {
        target,
        scenes: Object.entries(edits).map(([order, e]) => ({
          order: Number(order),
          ...(e.durationSec !== undefined && { durationSec: e.durationSec }),
          ...(e.narration !== undefined && { narration: e.narration }),
          ...(e.onScreenText !== undefined && { onScreenText: e.onScreenText ?? '' }),
          ...(e.transition !== undefined && { transition: e.transition ?? '' }),
          ...(e.mode !== undefined && { mode: e.mode }),
          ...(e.assetId !== undefined && { assetId: e.assetId }),
        })),
      }),
    onSuccess: (r) => {
      setPendingEdits(null);
      setVideoId(r.videoId);
      setJob(r.jobId);
      void list.refetch();
      toast('info', r.sameRevision ? 'Updating this revision — rendering again' : 'Rendering a new revision — it will need its own approval');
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
  // Matched on the exact file too: an updated revision never shows the old render's decision.
  const approval = v?.approvals.find((a) => a.revision === v.revision && a.checksum === v.checksum);
  const all = list.data ?? [];
  // Newest three (plus the one open) are shown; older ones fold away.
  const shown = showOlder ? all : all.filter((r, i) => i < 3 || r.id === videoId);
  const hidden = all.length - shown.length;
  const nextRevision = Math.max(0, ...all.map((x) => x.revision)) + 1;
  const current = all.find((r) => r.id === videoId) ?? null;

  return (
    <div className="space-y-6">
      <Card title="Revisions">
        <div className="flex flex-wrap items-center gap-2">
          {shown.map((r) => (
            <Button key={r.id} variant={r.id === videoId ? 'primary' : 'secondary'} onClick={() => setVideoId(r.id)}>
              Rev {r.revision} · {r.renderStatus.toLowerCase()}
              {r.approvals.some((a) => a.revision === r.revision && a.decision === 'APPROVED') ? ' ✓' : ''}
            </Button>
          ))}
          {hidden > 0 && (
            <button className="text-sm text-muted hover:text-ink" onClick={() => setShowOlder(true)}>
              + {hidden} older
            </button>
          )}
          {showOlder && all.length > 3 && (
            <button className="text-sm text-muted hover:text-ink" onClick={() => setShowOlder(false)}>
              Show fewer
            </button>
          )}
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
                    // Burned-in captions are already visible; only turn the track on when they are not.
                    default={v.outputSettings?.captions === false}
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
              <a
                className="mt-3 inline-block text-sm text-brand hover:underline"
                href={preview.data.downloadUrl ?? preview.data.url}
                download={preview.data.filename ?? true}
                title={preview.data.filename}
              >
                Download MP4
              </a>
            )}
            {!!v.formats?.length && (
              <ul className="mt-2 space-y-1 text-sm">
                {v.formats.map((f) => (
                  <li key={f.preset}>
                    <button
                      type="button"
                      className="text-brand hover:underline"
                      onClick={async () => {
                        try {
                          const d = await api.get<{ downloadUrl: string }>(`/videos/${v.id}/formats/${f.preset}/download`);
                          window.location.assign(d.downloadUrl);
                        } catch (e) {
                          toast('error', errorText(e));
                        }
                      }}
                    >
                      Download {EXTRA_FORMATS[f.preset as ExtraFormatId]?.label ?? f.preset}
                    </button>
                  </li>
                ))}
              </ul>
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

          <div className="lg:col-span-5">
            <SceneEditor
              key={v.id}
              scenes={v.scenes}
              projectId={projectId}
              rendering={rerender.isPending}
              onRender={(edits) => setPendingEdits(edits)}
              targetSec={v.outputSettings?.targetDurationSec ?? null}
              topic={topic}
            />
          </div>
        </div>
      )}
      <RevisionChoice
        open={!!pendingEdits}
        current={current}
        nextRevision={nextRevision}
        loading={rerender.isPending}
        onChoose={(target) => pendingEdits && rerender.mutate({ edits: pendingEdits, target })}
        onClose={() => setPendingEdits(null)}
      />
    </div>
  );
}
