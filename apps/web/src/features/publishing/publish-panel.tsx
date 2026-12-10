'use client';

import { ApiError } from '@uvs/api-client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClass } from '@/components/ui/button';
import { LoadingState } from '@/components/ui/states';
import {
  type PlatformInfo,
  type SocialAccount,
  useCheckAccount,
  usePlatforms,
  useProjectAccounts,
} from '@/features/social/api';
import { useContentItem } from '@/features/projects/api';
import { privacyLabel } from '@/features/social/integrations';
import type { VideoDetail } from '@/features/videos/api';
import {
  type DestinationInput,
  type MetadataProblem,
  type PublishBody,
  type PublishPreview,
  STATUS_LABEL,
  STATUS_TONE,
  usePreviewPublish,
  usePublish,
  usePublishDefaults,
  usePublishJobs,
} from './api';

const input =
  'w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100';
const link = 'text-indigo-700 hover:underline dark:text-indigo-300';

type Draft = Omit<DestinationInput, 'hashtags'> & { hashtags: string };

const browserZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
};
const ZONES: string[] = (() => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['UTC'];
  }
})();

/** Local "YYYY-MM-DDTHH:mm" an hour from now (rounded to 5 minutes), for the schedule field. */
const inAnHour = () => {
  const d = new Date(Date.now() + 3600_000);
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** A destination prefilled from the script's suggested metadata. */
function draftFor(
  a: SocialAccount,
  d: { title: string; description: string; caption: string; hashtags: string[] },
): Draft {
  return {
    socialAccountId: a.id,
    title: a.platform === 'YOUTUBE' ? d.title : '',
    caption: a.platform === 'YOUTUBE' ? d.description : d.caption,
    hashtags: d.hashtags.map((h) => `#${h}`).join(' '),
    // YouTube starts private (unreviewed apps can only post private); TikTok has no default.
    privacy: a.platform === 'YOUTUBE' ? 'private' : null,
    coverTimeSec: null,
    thumbnailAssetId: null,
    madeForKids: false,
    format: null,
  };
}

const toTags = (s: string) =>
  s
    .split(/[\s,]+/)
    .map((t) => t.replace(/^#/, '').trim())
    .filter(Boolean);

/**
 * Publish panel (P12-FE-01/02): pick accounts, adjust each platform's text and visibility, publish
 * now or schedule in a time zone, check everything, then confirm a summary. The server repeats
 * every check; this panel only helps the user get it right the first time.
 */
export function PublishPanel({ video }: { video: VideoDetail }) {
  // Only the channels of the video's own project are offered (the API enforces the same rule).
  const item = useContentItem(video.contentItemId);
  const projectId = item.data?.projectId;
  const accounts = useProjectAccounts(projectId);
  const platforms = usePlatforms();
  const defaults = usePublishDefaults(video.id);
  const history = usePublishJobs({ videoId: video.id });
  const preview = usePreviewPublish(video.id);
  const publish = usePublish(video.id);
  const check = useCheckAccount();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [tiktokPrivacy, setTiktokPrivacy] = useState<Record<string, string[]>>({});
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [localTime, setLocalTime] = useState(inAnHour);
  const [timezone, setTimezone] = useState(browserZone);
  const [checked, setChecked] = useState<PublishPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [problems, setProblems] = useState<MetadataProblem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // One key per confirmed attempt: a double click or a network retry never posts twice.
  const [idempotencyKey, setKey] = useState(() => crypto.randomUUID());

  const usable = useMemo(
    () => (accounts.data ?? []).filter((a) => a.status !== 'DISCONNECTED'),
    [accounts.data],
  );
  const info = (p: SocialAccount['platform']): PlatformInfo | undefined =>
    platforms.data?.find((x) => x.platform === p);

  const loadTiktokPrivacy = (id: string) => {
    check.mutate(id, {
      onSuccess: (r) => {
        setTiktokPrivacy((cur) => ({ ...cur, [id]: r.limits?.privacy ?? [] }));
      },
    });
  };

  // The project's pre-selected channels start ticked, once, when everything has loaded.
  const preselected = useRef(false);
  useEffect(() => {
    if (preselected.current || !accounts.data || !defaults.data) return;
    preselected.current = true;
    const picks = accounts.data.filter((a) => a.isDefault && a.status === 'CONNECTED');
    if (!picks.length) return;
    const dd = defaults.data;
    setDrafts(Object.fromEntries(picks.map((a) => [a.id, draftFor(a, dd)])));
    // TikTok's visibility choices come from the account; at most one lookup at a time.
    const tiktok = picks.find((a) => a.platform === 'TIKTOK');
    if (tiktok) loadTiktokPrivacy(tiktok.id);
  }, [accounts.data, defaults.data]);

  // Any change after a check means the summary is stale.
  useEffect(() => {
    setChecked(null);
    setConfirmed(false);
  }, [drafts, when, localTime, timezone]);

  if (item.isPending || accounts.isPending || platforms.isPending || defaults.isPending)
    return <LoadingState label="Loading publishing options" />;
  if (!defaults.data) return null;
  const d = defaults.data;

  const toggle = (a: SocialAccount) => {
    setProblems([]);
    setDrafts((cur) => {
      if (cur[a.id]) {
        const { [a.id]: _gone, ...rest } = cur;
        return rest;
      }
      return { ...cur, [a.id]: draftFor(a, d) };
    });
    if (a.platform === 'TIKTOK' && !tiktokPrivacy[a.id]) loadTiktokPrivacy(a.id);
  };
  const patch = (id: string, p: Partial<Draft>) => {
    setDrafts((cur) => {
      const was = cur[id];
      return was ? { ...cur, [id]: { ...was, ...p } } : cur;
    });
  };

  const body = (): PublishBody => ({
    revision: video.revision,
    checksum: video.checksum ?? '',
    confirm: true,
    idempotencyKey,
    destinations: Object.values(drafts).map((x) => ({ ...x, hashtags: toTags(x.hashtags) })),
    ...(when === 'later' ? { schedule: { localTime, timezone } } : {}),
  });
  const onError = (e: unknown) => {
    if (e instanceof ApiError) {
      const det = e.details as { problems?: MetadataProblem[] } | undefined;
      setProblems(det?.problems ?? []);
      setError(e.message);
    } else setError('Something went wrong. Try again.');
  };
  const runCheck = () => {
    setError(null);
    setProblems([]);
    setDone(null);
    preview.mutate(body(), { onSuccess: setChecked, onError });
  };
  const send = () => {
    setError(null);
    publish.mutate(body(), {
      onSuccess: (r) => {
        setDone(
          r.scheduledAt
            ? `Scheduled ${String(r.jobs.length)} post${r.jobs.length > 1 ? 's' : ''} for ${checked?.scheduledLocal ?? r.scheduledAt}.`
            : `Sending ${String(r.jobs.length)} post${r.jobs.length > 1 ? 's' : ''} now.`,
        );
        setDrafts({});
        setChecked(null);
        setConfirmed(false);
        setKey(crypto.randomUUID());
      },
      onError,
    });
  };

  const chosen = Object.values(drafts);
  const problemFor = (id: string) => problems.find((p) => p.socialAccountId === id);
  const warningsFor = (id: string) =>
    checked?.warnings.find((w) => w.socialAccountId === id)?.warnings ?? [];

  return (
    <section aria-labelledby="publish-h" className="space-y-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="publish-h" className="text-base font-semibold">
          Publish revision {video.revision}
        </h2>
        <Link href={`/publishing?videoId=${video.id}`} className={link}>
          Publishing history
        </Link>
      </div>

      {history.data?.items.length ? (
        <ul className="flex flex-wrap gap-2" aria-label="Posts of this revision">
          {history.data.items.slice(0, 6).map((j) => (
            <li key={j.id} className="flex items-center gap-1.5 rounded border px-2 py-1 text-xs">
              {info(j.platform)?.label ?? j.platform} · {j.account.displayName}
              <Badge tone={STATUS_TONE[j.status]}>{STATUS_LABEL[j.status]}</Badge>
              {j.remoteUrl ? (
                <a href={j.remoteUrl} target="_blank" rel="noreferrer" className={link}>
                  Open
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {!usable.length ? (
        <p className="rounded-lg bg-zinc-100 p-3 dark:bg-zinc-800">
          This project has no channels yet.{' '}
          <Link href={`/projects/${projectId ?? ''}/settings#channels`} className={link}>
            Add YouTube, Instagram or TikTok accounts to this project
          </Link>{' '}
          to publish.
        </p>
      ) : (
        <fieldset>
          <legend className="mb-2 font-medium">Where to post</legend>
          <p className="mb-2 text-xs text-zinc-500">
            This project&apos;s channels.{' '}
            <Link href={`/projects/${projectId ?? ''}/settings#channels`} className={link}>
              Change them
            </Link>
          </p>
          <div className="flex flex-wrap gap-2">
            {usable.map((a) => {
              const on = !!drafts[a.id];
              const ok = a.status === 'CONNECTED';
              return (
                <label
                  key={a.id}
                  className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 ${on ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950' : 'border-zinc-300 dark:border-zinc-700'} ${ok ? '' : 'opacity-60'}`}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!ok}
                    onChange={() => {
                      toggle(a);
                    }}
                  />
                  <span>
                    <span className="font-medium">{info(a.platform)?.label ?? a.platform}</span> ·{' '}
                    {a.displayName}
                    {ok ? null : (
                      <span className="block text-xs text-red-700 dark:text-red-300">
                        Reconnect in Integrations
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      {chosen.map((x) => {
        const a = usable.find((u) => u.id === x.socialAccountId);
        if (!a) return null;
        const p = info(a.platform);
        const caps = p?.capabilities;
        const privacy =
          a.platform === 'TIKTOK' ? (tiktokPrivacy[a.id] ?? []) : (caps?.privacy ?? []);
        const problem = problemFor(a.id);
        const warns = warningsFor(a.id);
        const tags = toTags(x.hashtags);
        return (
          <fieldset
            key={a.id}
            className="space-y-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
          >
            <legend className="px-1 font-medium">
              {p?.label} · {a.displayName}
            </legend>
            {video.formats?.length ? (
              <label className="block">
                <span className="mb-1 block">Video file</span>
                <select
                  className={input}
                  value={x.format ?? ''}
                  onChange={(e) => {
                    patch(a.id, { format: e.target.value || null });
                  }}
                >
                  <option value="">
                    Main file ({video.settings.width}×{video.settings.height})
                  </option>
                  {video.formats.map((f) => (
                    <option key={f.preset} value={f.preset}>
                      {f.width}×{f.height} ({f.preset})
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {caps?.titleMax ? (
              <label className="block">
                <span className="mb-1 flex justify-between">
                  <span>Title</span>
                  <span className="text-xs text-zinc-500">
                    {x.title.length}/{caps.titleMax}
                  </span>
                </span>
                <input
                  className={input}
                  value={x.title}
                  maxLength={150}
                  onChange={(e) => {
                    patch(a.id, { title: e.target.value });
                  }}
                />
              </label>
            ) : null}
            <label className="block">
              <span className="mb-1 flex justify-between">
                <span>{a.platform === 'YOUTUBE' ? 'Description' : 'Caption'}</span>
                <span className="text-xs text-zinc-500">
                  {x.caption.length}/{caps?.captionMax ?? 5000}
                </span>
              </span>
              <textarea
                className={`${input} min-h-24`}
                value={x.caption}
                maxLength={5000}
                onChange={(e) => {
                  patch(a.id, { caption: e.target.value });
                }}
              />
            </label>
            <label className="block">
              <span className="mb-1 flex justify-between">
                <span>Hashtags</span>
                <span className="text-xs text-zinc-500">
                  {tags.length}/{caps?.hashtagsMax ?? 30}
                </span>
              </span>
              <input
                className={input}
                value={x.hashtags}
                placeholder="#cats #science"
                onChange={(e) => {
                  patch(a.id, { hashtags: e.target.value });
                }}
              />
            </label>
            <div className="flex flex-wrap gap-4">
              {a.platform === 'INSTAGRAM' ? null : (
                <label className="block">
                  <span className="mb-1 block">Who can see it</span>
                  {a.platform === 'TIKTOK' && check.isPending && !tiktokPrivacy[a.id] ? (
                    <span className="text-xs text-zinc-500">Reading options from TikTok…</span>
                  ) : (
                    <select
                      className={input}
                      value={x.privacy ?? ''}
                      onChange={(e) => {
                        patch(a.id, { privacy: e.target.value || null });
                      }}
                    >
                      {a.platform === 'TIKTOK' ? <option value="">Choose…</option> : null}
                      {privacy.map((o) => (
                        <option key={o} value={o}>
                          {privacyLabel(o)}
                        </option>
                      ))}
                    </select>
                  )}
                </label>
              )}
              {caps?.coverFrame ? (
                <label className="block">
                  <span className="mb-1 block">Cover frame (seconds)</span>
                  <input
                    type="number"
                    min={0}
                    max={d.durationSec ?? 3600}
                    step={0.5}
                    className={`${input} w-28`}
                    value={x.coverTimeSec ?? ''}
                    onChange={(e) => {
                      patch(a.id, {
                        coverTimeSec: e.target.value === '' ? null : Number(e.target.value),
                      });
                    }}
                  />
                </label>
              ) : null}
              {a.platform === 'YOUTUBE' ? (
                <label className="flex items-center gap-2 self-end">
                  <input
                    type="checkbox"
                    checked={x.madeForKids}
                    onChange={(e) => {
                      patch(a.id, { madeForKids: e.target.checked });
                    }}
                  />
                  Made for kids
                </label>
              ) : null}
            </div>
            {caps?.customThumbnail ? (
              <p className="text-xs text-zinc-500">Thumbnail: the render’s poster frame is used.</p>
            ) : null}
            {problem ? (
              <ul role="alert" className="list-disc pl-5 text-red-700 dark:text-red-300">
                {problem.errors.map((e) => (
                  <li key={e.field + e.message}>{e.message}</li>
                ))}
              </ul>
            ) : null}
            {warns.length ? (
              <ul className="list-disc pl-5 text-amber-800 dark:text-amber-300">
                {warns.map((w) => (
                  <li key={w.field + w.message}>{w.message}</li>
                ))}
              </ul>
            ) : null}
          </fieldset>
        );
      })}

      {chosen.length ? (
        <fieldset className="space-y-2">
          <legend className="mb-1 font-medium">When</legend>
          <label className="mr-4 inline-flex items-center gap-2">
            <input
              type="radio"
              name="when"
              checked={when === 'now'}
              onChange={() => {
                setWhen('now');
              }}
            />
            Publish now
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="radio"
              name="when"
              checked={when === 'later'}
              onChange={() => {
                setWhen('later');
              }}
            />
            Schedule
          </label>
          {when === 'later' ? (
            <div className="flex flex-wrap gap-3">
              <label>
                <span className="mb-1 block">Date and time</span>
                <input
                  type="datetime-local"
                  className={input}
                  value={localTime}
                  onChange={(e) => {
                    setLocalTime(e.target.value);
                  }}
                />
              </label>
              <label>
                <span className="mb-1 block">Time zone</span>
                <select
                  className={input}
                  value={timezone}
                  onChange={(e) => {
                    setTimezone(e.target.value);
                  }}
                >
                  {(ZONES.includes(timezone) ? ZONES : [timezone, ...ZONES]).map((z) => (
                    <option key={z} value={z}>
                      {z}
                    </option>
                  ))}
                </select>
              </label>
              <p className="basis-full text-xs text-zinc-500">
                We send the post at this time; it stays editable and cancellable until then. If the
                approval is withdrawn or a new revision is rendered, scheduled posts are cancelled.
              </p>
            </div>
          ) : null}
        </fieldset>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 p-3 text-red-800 dark:bg-red-950 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}
      {done ? (
        <p
          role="status"
          className="rounded-lg bg-emerald-50 p-3 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
        >
          {done}{' '}
          <Link href={`/publishing?videoId=${video.id}`} className={link}>
            Follow progress
          </Link>
        </p>
      ) : null}

      {chosen.length && !checked ? (
        <Button onClick={runCheck} disabled={preview.isPending}>
          {preview.isPending ? 'Checking…' : 'Check and continue'}
        </Button>
      ) : null}

      {checked ? (
        <div
          role="dialog"
          aria-labelledby="confirm-h"
          className="space-y-3 rounded-lg border-2 border-indigo-500 p-4"
        >
          <h3 id="confirm-h" className="font-semibold">
            Confirm
          </h3>
          <ul className="list-disc pl-5">
            {chosen.map((x) => {
              const a = usable.find((u) => u.id === x.socialAccountId);
              return (
                <li key={x.socialAccountId}>
                  {a ? info(a.platform)?.label : ''} · {a?.displayName}
                  {x.privacy ? ` · ${privacyLabel(x.privacy)}` : ''}
                  {x.title ? ` · “${x.title}”` : ''}
                </li>
              );
            })}
          </ul>
          <p>
            {checked.scheduledLocal
              ? `Scheduled for ${checked.scheduledLocal}.`
              : 'Posts are sent right away.'}{' '}
            Revision {video.revision}, SHA-256 <code className="break-all">{video.checksum}</code>.
            Posts are labelled as AI-generated where the platform supports it.
          </p>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => {
                setConfirmed(e.target.checked);
              }}
            />
            <span>I have reviewed this revision and want to post it to these accounts.</span>
          </label>
          <div className="flex gap-2">
            <Button onClick={send} disabled={!confirmed || publish.isPending}>
              {publish.isPending
                ? 'Sending…'
                : checked.scheduledLocal
                  ? 'Schedule posts'
                  : 'Publish now'}
            </Button>
            <button
              type="button"
              className={buttonClass('secondary')}
              onClick={() => {
                setChecked(null);
              }}
            >
              Back
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
