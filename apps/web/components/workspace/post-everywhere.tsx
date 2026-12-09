'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { PLATFORM_NAMES, useChannels, type ChannelAccount, type PlatformId } from '@/components/channels';
import { Button, Dialog } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import type { Video } from './types';

interface Caps {
  platform: PlatformId;
  configured: boolean;
  privacyOptions: string[];
  thumbnail: { supported: boolean };
}
interface Result {
  accountId: string;
  platform: PlatformId;
  account: string;
  ok: boolean;
  error?: string;
}
type Privacy = 'public' | 'private';

/**
 * One confirmation posts the approved video to every linked account (or one channel's), each with
 * the script's title, caption, platform hashtags and the auto thumbnail. Untick any account to
 * leave it out; for full control per platform use the form in the Post step.
 */
export function PostEverywhereDialog({ open, onClose, video, title }: { open: boolean; onClose: () => void; video: Video; title: string }) {
  const toast = useUI((s) => s.toast);
  const qc = useQueryClient();
  const [scope, setScope] = useState('all');
  const [skip, setSkip] = useState<string[]>([]);
  const [privacy, setPrivacy] = useState<Privacy>('public');

  const accounts = useQuery({ queryKey: ['social-accounts'], queryFn: () => api.get<ChannelAccount[]>('/social-accounts'), enabled: open });
  const caps = useQuery({ queryKey: ['platforms'], queryFn: () => api.get<Caps[]>('/platforms'), enabled: open });
  const channels = useChannels();
  const thumb = useQuery({
    queryKey: ['thumbnail', video.id, video.revision],
    queryFn: () => api.get<{ assetId: string | null; url: string | null }>(`/videos/${video.id}/thumbnail`),
    enabled: open,
  });
  const tags = useQuery({
    queryKey: ['hashtags', video.id],
    queryFn: () => api.get<{ platform: PlatformId; hashtags: string[] }[]>(`/videos/${video.id}/hashtags`),
    enabled: open,
  });

  const capsBy = useMemo(() => new Map((caps.data ?? []).map((c) => [c.platform, c])), [caps.data]);
  const inScope = (accounts.data ?? []).filter((a) => a.status === 'CONNECTED' && (scope === 'all' || a.channelId === scope));
  const problem = (a: ChannelAccount): string | null => {
    const c = capsBy.get(a.platform);
    if (!c?.configured) return 'set up its app keys first';
    if (!c.privacyOptions.includes(privacy)) return `can only post as ${c.privacyOptions.join(' or ')}`;
    return null;
  };
  const chosen = inScope.filter((a) => !skip.includes(a.id) && !problem(a));

  const post = useMutation({
    mutationFn: () =>
      api.post<{ results: Result[] }>(`/videos/${video.id}/publish-all`, {
        privacy,
        ...(scope === 'all' ? {} : { channelId: scope }),
        skipAccountIds: inScope.filter((a) => !chosen.includes(a)).map((a) => a.id),
        confirm: true,
      }),
    onSuccess: ({ results }) => {
      const ok = results.filter((r) => r.ok);
      if (ok.length) toast('success', `Posting to ${ok.length} account${ok.length === 1 ? '' : 's'}. Track it in Posting history.`);
      for (const r of results.filter((x) => !x.ok)) toast('error', `${PLATFORM_NAMES[r.platform]} (${r.account}): ${r.error}`);
      void qc.invalidateQueries({ queryKey: ['publish-jobs'] });
      onClose();
    },
    onError: (e) => toast('error', errorText(e)),
  });

  return (
    <Dialog
      open={open}
      size="xl"
      title="Post to your linked accounts"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Not now
          </Button>
          <Button disabled={!chosen.length} loading={post.isPending} onClick={() => post.mutate()}>
            {chosen.length ? `Post to ${chosen.length} account${chosen.length === 1 ? '' : 's'}` : 'No account selected'}
          </Button>
        </>
      }
    >
      <div className="mt-3 space-y-4 text-sm">
        {accounts.data && !accounts.data.some((a) => a.status === 'CONNECTED') ? (
          <p className="rounded-lg bg-amber-50 p-3 text-amber-900">
            No linked accounts yet.{' '}
            <Link href="/integrations" className="font-medium underline">
              Connect YouTube, Instagram or TikTok
            </Link>{' '}
            first, or download the video from the Export step.
          </p>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label">Post to</span>
            <select className="input" value={scope} onChange={(e) => (setScope(e.target.value), setSkip([]))}>
              <option value="all">All linked accounts</option>
              {(channels.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  Channel: {c.name}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend className="label">Who can see it</legend>
            <div className="flex gap-3 pt-1.5">
              {(['public', 'private'] as const).map((p) => (
                <label key={p} className="flex items-center gap-1.5">
                  <input type="radio" name="privacy" checked={privacy === p} onChange={() => setPrivacy(p)} />
                  {p === 'public' ? 'Everyone' : 'Only me'}
                </label>
              ))}
            </div>
          </fieldset>
        </div>

        <ul className="divide-y divide-line rounded-lg border border-line empty:hidden">
          {inScope.map((a) => {
            const why = problem(a);
            return (
              <li key={a.id} className="flex items-center gap-3 px-3 py-2">
                <input
                  type="checkbox"
                  aria-label={`Post to ${a.displayName}`}
                  disabled={!!why}
                  checked={!why && !skip.includes(a.id)}
                  onChange={(e) => setSkip(e.target.checked ? skip.filter((x) => x !== a.id) : [...skip, a.id])}
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{a.displayName}</span>
                  <span className="block text-xs text-muted">
                    {PLATFORM_NAMES[a.platform]}
                    {why ? ` · ${why}` : ` · ${(tags.data?.find((t) => t.platform === a.platform)?.hashtags ?? []).join(' ')}`}
                  </span>
                </span>
              </li>
            );
          })}
          {!inScope.length && accounts.data?.some((a) => a.status === 'CONNECTED') && (
            <li className="px-3 py-2 text-muted">No connected accounts in this channel.</li>
          )}
        </ul>

        <div className="flex gap-3 rounded-lg bg-slate-50 p-3">
          {thumb.data?.url ? <img src={thumb.data.url} alt="Auto thumbnail" className="h-20 w-36 shrink-0 rounded-md object-cover" /> : null}
          <div className="min-w-0 text-xs text-muted">
            <p className="text-sm font-medium text-ink">{title}</p>
            <p>Title, caption and hashtags come from the approved script; any image credits are added automatically.</p>
            <p>{thumb.data?.url ? 'This thumbnail is set on YouTube (Instagram and TikTok pick their own cover).' : 'No auto thumbnail for this revision.'}</p>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/** The thumbnail made with this revision's render (shown at review; used for YouTube). */
export function AutoThumbnail({ video }: { video: Video }) {
  const thumb = useQuery({
    queryKey: ['thumbnail', video.id, video.revision],
    queryFn: () => api.get<{ assetId: string | null; url: string | null }>(`/videos/${video.id}/thumbnail`),
    enabled: video.renderStatus === 'READY',
  });
  if (!thumb.data?.url) return null;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line bg-white p-3">
      <img src={thumb.data.url} alt={`Thumbnail for revision ${video.revision}`} className="h-24 w-44 shrink-0 rounded-md object-cover" />
      <div className="text-xs text-muted">
        <p className="text-sm font-medium text-ink">Thumbnail (made automatically)</p>
        <p>A frame from this video with its hook text. It is used on YouTube when you post, and saved in Photos &amp; clips.</p>
      </div>
    </div>
  );
}
