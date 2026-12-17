'use client';

import { ApiError } from '@uvs/api-client';
import Link from 'next/link';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClass } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { formatDate } from '@/lib/labels';
import { type VideoDetail, useVideo, useVideos, type VideoView } from '@/features/videos/api';
import { REVIEW_LABEL, REVIEW_TONE, VideoPlayer } from '@/features/videos/video-studio';
import { PublishPanel } from '@/features/publishing/publish-panel';
import { useApprovalHistory, useDecide, usePublishability, useVideoApproval } from './api';

const link = 'text-indigo-700 hover:underline dark:text-indigo-300';
const input =
  'w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';

/** Review & Approval (PRD §9): preview, compare revisions, decide, and see the audit history. */
export function ReviewStudio({
  itemId,
  initialVideoId,
}: {
  itemId: string;
  initialVideoId?: string;
}) {
  const videos = useVideos(itemId);
  const [picked, setPicked] = useState<string | null>(initialVideoId ?? null);
  const [compareId, setCompareId] = useState<string>('');
  if (videos.isPending) return <LoadingState label="Loading revisions" />;
  if (videos.isError)
    return <ErrorState message="Could not load revisions." onRetry={() => void videos.refetch()} />;
  const ready = videos.data.filter((v) => v.status === 'READY');
  if (!ready.length)
    return (
      <EmptyState
        icon="play"
        title="Nothing to review yet"
        description="Render a video in Video Studio first. Each render is a new revision to review."
        action={
          <Link href={`/content/${itemId}/video`} className={buttonClass()}>
            Open Video Studio
          </Link>
        }
      />
    );
  const current = ready.find((v) => v.id === picked) ?? ready[0];
  if (!current) return null;
  const others = ready.filter((v) => v.id !== current.id);
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-sm">
          <span className="mb-1 block font-medium">Revision</span>
          <select
            className={input}
            value={current.id}
            onChange={(e) => {
              setPicked(e.target.value);
              setCompareId('');
            }}
          >
            {ready.map((v) => (
              <option key={v.id} value={v.id}>
                Revision {v.revision} — {REVIEW_LABEL[v.review.state]}
              </option>
            ))}
          </select>
        </label>
        {others.length ? (
          <label className="text-sm">
            <span className="mb-1 block font-medium">Compare with</span>
            <select
              className={input}
              value={compareId}
              onChange={(e) => {
                setCompareId(e.target.value);
              }}
            >
              <option value="">No comparison</option>
              {others.map((v) => (
                <option key={v.id} value={v.id}>
                  Revision {v.revision}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      <RevisionReview key={current.id} itemId={itemId} video={current} compareId={compareId} />
      <History itemId={itemId} videos={videos.data} />
    </div>
  );
}

function RevisionReview({
  itemId,
  video,
  compareId,
}: {
  itemId: string;
  video: VideoView;
  compareId: string;
}) {
  const d = useVideo(video.id);
  const other = useVideo(compareId || null);
  if (d.isPending) return <LoadingState />;
  if (d.isError) return <ErrorState message="Could not load this revision." />;
  return (
    <>
      <div
        className={`grid gap-6 ${compareId ? 'md:grid-cols-2' : 'md:grid-cols-[minmax(0,22rem)_1fr]'}`}
      >
        <div>
          <h2 className="mb-2 font-semibold">
            Revision {d.data.revision}{' '}
            <Badge tone={REVIEW_TONE[d.data.review.state]}>
              {REVIEW_LABEL[d.data.review.state]}
            </Badge>
          </h2>
          <VideoPlayer video={d.data} />
        </div>
        {compareId ? (
          <div>
            {other.data ? (
              <>
                <h2 className="mb-2 font-semibold">
                  Revision {other.data.revision}{' '}
                  <Badge tone={REVIEW_TONE[other.data.review.state]}>
                    {REVIEW_LABEL[other.data.review.state]}
                  </Badge>
                </h2>
                <VideoPlayer video={other.data} />
              </>
            ) : (
              <LoadingState />
            )}
          </div>
        ) : (
          <Decision itemId={itemId} video={d.data} />
        )}
      </div>
      {compareId && other.data ? (
        <>
          <Comparison a={d.data} b={other.data} />
          <Decision itemId={itemId} video={d.data} />
        </>
      ) : null}
      {d.data.review.state === 'APPROVED' ? (
        <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <PublishPanel video={d.data} />
        </div>
      ) : null}
      <Scenes itemId={itemId} video={d.data} />
    </>
  );
}

function Decision({ itemId, video }: { itemId: string; video: VideoDetail }) {
  const status = useVideoApproval(video.id);
  const publish = usePublishability(video.id, video.revision);
  const decide = useDecide(itemId, video.id, video.revision);
  const [comment, setComment] = useState('');
  const state = status.data?.state ?? video.review.state;
  const checksum = video.checksum ?? '';
  const send = (decision: 'approve' | 'reject') => {
    decide.mutate(
      { decision, checksum, comment },
      {
        onSuccess: () => {
          setComment('');
        },
      },
    );
  };
  return (
    <section aria-labelledby="decision-h" className="space-y-4 text-sm">
      <h2 id="decision-h" className="font-semibold">
        Decision
      </h2>
      {state === 'SUPERSEDED' ? (
        <p className="rounded-lg bg-zinc-100 p-3 dark:bg-zinc-800">
          Revision {status.data?.supersededBy ?? ''} replaces this one. Approval never carries over:
          review the newer revision instead.
        </p>
      ) : null}
      {status.data?.approval ? (
        <p className="rounded-lg bg-emerald-50 p-3 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
          Approved {formatDate(status.data.approval.createdAt)}. This approval covers only revision{' '}
          {video.revision} with the checksum below. Any new render needs a new approval.
          {status.data.approval.comment ? (
            <span className="mt-1 block">“{status.data.approval.comment}”</span>
          ) : null}
        </p>
      ) : null}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        <dt className="text-zinc-500">Revision</dt>
        <dd>{video.revision}</dd>
        <dt className="text-zinc-500">SHA-256</dt>
        <dd>
          <code className="break-all">{checksum}</code>
        </dd>
        <dt className="text-zinc-500">Checks</dt>
        <dd>
          {video.validation?.passed
            ? `All ${String(video.validation.checks.length)} technical checks passed`
            : 'Technical checks failed'}
          {video.validation?.notes?.map((n) => (
            <span key={n} className="mt-1 block text-amber-700 dark:text-amber-300">
              {n}
            </span>
          ))}
        </dd>
        <dt className="text-zinc-500">Publishing</dt>
        <dd>
          {publish.data
            ? publish.data.publishable
              ? 'Allowed for this exact file'
              : (publish.data.message ?? 'Blocked')
            : '…'}
        </dd>
      </dl>
      {state === 'SUPERSEDED' ? null : (
        <div className="space-y-2">
          <label className="block">
            <span className="mb-1 block font-medium">Comment</span>
            <textarea
              className={input}
              rows={3}
              maxLength={2000}
              value={comment}
              onChange={(e) => {
                setComment(e.target.value);
              }}
              placeholder="Required when requesting changes: say what needs to change."
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={decide.isPending || state === 'APPROVED' || !checksum}
              onClick={() => {
                send('approve');
              }}
            >
              Approve revision {video.revision}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={decide.isPending || comment.trim().length < 3 || !checksum}
              onClick={() => {
                send('reject');
              }}
            >
              Request changes
            </Button>
          </div>
          <p className="text-xs text-zinc-500">
            Watch the whole video before deciding. Your decision is recorded against this exact
            file.
          </p>
          {decide.isError ? (
            <p role="alert" className="text-red-700 dark:text-red-300">
              {decide.error instanceof ApiError ? decide.error.message : 'Could not save.'}
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}

/** What changed between two revisions: settings, and per scene media, text and timing. */
export function diffRevisions(a: VideoDetail, b: VideoDetail): { scope: string; change: string }[] {
  const out: { scope: string; change: string }[] = [];
  const setting = (label: string, x: unknown, y: unknown) => {
    if (String(x) !== String(y))
      out.push({ scope: 'Video', change: `${label}: ${String(y)} → ${String(x)}` });
  };
  setting('Mode', a.mode, b.mode);
  setting(
    'Size',
    `${String(a.settings.width)}×${String(a.settings.height)}`,
    `${String(b.settings.width)}×${String(b.settings.height)}`,
  );
  setting('Frame rate', a.settings.fps, b.settings.fps);
  setting(
    'Burned-in subtitles',
    a.settings.burnSubtitles ? 'on' : 'off',
    b.settings.burnSubtitles ? 'on' : 'off',
  );
  setting('Title card', a.settings.showTitle ? 'on' : 'off', b.settings.showTitle ? 'on' : 'off');
  if (a.scriptVersionId !== b.scriptVersionId)
    out.push({ scope: 'Video', change: 'Made from a different script version' });
  setting('Length', `${(a.durationSec ?? 0).toFixed(1)} s`, `${(b.durationSec ?? 0).toFixed(1)} s`);
  const n = Math.max(a.scenes.length, b.scenes.length);
  for (let i = 0; i < n; i++) {
    const x = a.scenes[i];
    const y = b.scenes[i];
    const scope = `Scene ${String(i + 1)}`;
    if (!x || !y) {
      out.push({ scope, change: x ? 'Added' : 'Removed' });
      continue;
    }
    if (x.visualAssetId !== y.visualAssetId) out.push({ scope, change: 'Different visual' });
    if (x.voiceAssetId !== y.voiceAssetId) out.push({ scope, change: 'Different narration audio' });
    if (x.narration !== y.narration) out.push({ scope, change: 'Narration text changed' });
    if (x.onScreenText !== y.onScreenText) out.push({ scope, change: 'On-screen text changed' });
    if (x.mode !== y.mode)
      out.push({ scope, change: `Mode: ${y.mode.toLowerCase()} → ${x.mode.toLowerCase()}` });
    if (x.transition !== y.transition)
      out.push({
        scope,
        change: `Transition: ${y.transition.toLowerCase()} → ${x.transition.toLowerCase()}`,
      });
  }
  return out;
}

function Comparison({ a, b }: { a: VideoDetail; b: VideoDetail }) {
  const changes = diffRevisions(a, b);
  return (
    <section aria-labelledby="compare-h" className="text-sm">
      <h2 id="compare-h" className="mb-2 font-semibold">
        Changes from revision {b.revision} to revision {a.revision}
      </h2>
      {changes.length ? (
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-200 dark:border-zinc-800">
              <th scope="col" className="py-1 pr-3 font-medium">
                Where
              </th>
              <th scope="col" className="py-1 font-medium">
                Change
              </th>
            </tr>
          </thead>
          <tbody>
            {changes.map((c, i) => (
              <tr key={i} className="border-b border-zinc-100 dark:border-zinc-800/60">
                <td className="py-1 pr-3 whitespace-nowrap text-zinc-500">{c.scope}</td>
                <td className="py-1">{c.change}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-zinc-500">
          Same settings and media. The files still differ in checksum, so each needs its own
          approval.
        </p>
      )}
    </section>
  );
}

function Scenes({ itemId, video }: { itemId: string; video: VideoDetail }) {
  return (
    <section aria-labelledby="scenes-h" className="space-y-3 text-sm">
      <div>
        <h2 id="scenes-h" className="font-semibold">
          Scenes
        </h2>
        <p className="text-xs text-zinc-500">
          To change a scene, edit its script (saved as a new version) or swap or regenerate its
          media, then render again. The new render is a new revision and needs its own approval.
        </p>
      </div>
      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {video.scenes.map((s) => (
          <li
            key={s.index}
            className="flex gap-3 rounded-xl border border-zinc-200 p-2 dark:border-zinc-800"
          >
            {s.thumbnailUrl ? (
              <img
                src={s.thumbnailUrl}
                alt=""
                className="h-24 w-16 shrink-0 rounded object-cover"
              />
            ) : (
              <div className="h-24 w-16 shrink-0 rounded bg-zinc-100 dark:bg-zinc-800" />
            )}
            <div className="min-w-0 space-y-1">
              <p className="font-medium">
                Scene {s.index + 1}{' '}
                <span className="text-xs font-normal text-zinc-500">
                  {s.startSec !== null ? `starts at ${s.startSec.toFixed(1)} s` : ''} ·{' '}
                  {s.mode === 'AI_ANIMATION' ? 'AI' : 'Template'}
                </span>
              </p>
              {s.onScreenText ? <p className="text-xs font-medium">{s.onScreenText}</p> : null}
              <p className="line-clamp-3 text-xs text-zinc-600 dark:text-zinc-400">{s.narration}</p>
              <p className="flex gap-3 text-xs">
                <Link href={`/content/${itemId}/script`} className={link}>
                  Edit script
                </Link>
                <Link href={`/content/${itemId}/media`} className={link}>
                  Change media
                </Link>
              </p>
            </div>
          </li>
        ))}
      </ol>
      <Link href={`/content/${itemId}/video`} className={buttonClass('secondary')}>
        Render a new revision
      </Link>
    </section>
  );
}

function History({ itemId, videos }: { itemId: string; videos: VideoView[] }) {
  const h = useApprovalHistory(itemId);
  if (h.isPending) return <LoadingState label="Loading history" />;
  if (h.isError) return <ErrorState message="Could not load the review history." />;
  return (
    <section aria-labelledby="history-h" className="text-sm">
      <h2 id="history-h" className="mb-2 font-semibold">
        Review history
      </h2>
      {h.data.length ? (
        <ol className="space-y-2">
          {h.data.map((a) => (
            <li key={a.id} className="rounded-lg border border-zinc-200 p-2 dark:border-zinc-800">
              <p>
                <Badge tone={a.decision === 'APPROVED' ? 'green' : 'red'}>
                  {a.decision === 'APPROVED' ? 'Approved' : 'Changes requested'}
                </Badge>{' '}
                revision {a.revision} · {formatDate(a.createdAt)}
                {videos.some((v) => v.id === a.videoId) ? null : ' · video removed'}
              </p>
              {a.comment ? <p className="mt-1">“{a.comment}”</p> : null}
              {a.revokedAt ? (
                <p className="mt-1 text-xs text-zinc-500">
                  Withdrawn {formatDate(a.revokedAt)}: {a.revokedReason}
                  {a.supersededByRevision ? ` (revision ${String(a.supersededByRevision)})` : ''}
                </p>
              ) : null}
              <p className="mt-1 text-xs text-zinc-500">
                SHA-256 <code className="break-all">{a.checksum}</code>
              </p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-zinc-500">No decisions yet.</p>
      )}
    </section>
  );
}
