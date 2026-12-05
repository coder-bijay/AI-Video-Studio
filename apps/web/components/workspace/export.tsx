'use client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorBox, Loading } from '@/components/ui';
import { api } from '@/lib/api';
import { useUI } from '@/lib/store';
import type { Video } from './types';

export interface HashtagSuggestion {
  platform: 'YOUTUBE' | 'INSTAGRAM' | 'TIKTOK';
  hashtags: string[];
  alternatives: string[];
  recommended: number;
}
interface ExportPackage {
  videoId: string;
  revision: number;
  checksum: string;
  durationSec: number | null;
  filename: string;
  url: string;
  title: string;
  description: string;
  platforms: (HashtagSuggestion & { caption: string })[];
}

const LABEL: Record<HashtagSuggestion['platform'], string> = { YOUTUBE: 'YouTube Shorts', INSTAGRAM: 'Instagram Reels', TIKTOK: 'TikTok' };

export function isApproved(v: Video | null | undefined): boolean {
  return !!v?.checksum && v.approvals.some((a) => a.revision === v.revision && a.decision === 'APPROVED' && a.checksum === v.checksum);
}

/** Copies text and says so; falls back to selecting nothing silently if the clipboard is blocked. */
function useCopy() {
  const toast = useUI((s) => s.toast);
  return async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('success', `${what} copied`);
    } catch {
      toast('error', 'Copy failed — select the text and copy it manually');
    }
  };
}

/** Phase 12 — export path: download the approved MP4 and copy a ready caption + hashtags per platform. */
export function ExportPanel({ video }: { video: Video | null }) {
  const approved = isApproved(video);
  const pkg = useQuery({
    queryKey: ['export', video?.id, video?.checksum],
    queryFn: () => api.get<ExportPackage>(`/videos/${video!.id}/export`),
    enabled: approved,
    // The download link is signed for 15 minutes.
    staleTime: 10 * 60_000,
  });
  const [platform, setPlatform] = useState<HashtagSuggestion['platform']>('TIKTOK');
  const [added, setAdded] = useState<string[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const copy = useCopy();

  if (!video) return <Empty title="Nothing to export yet">Render a video first.</Empty>;
  if (!approved)
    return (
      <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
        Approve revision {video.revision} in the review step first. Export, like publishing, only uses the exact revision you approved.
      </p>
    );
  if (pkg.isLoading) return <Loading />;
  if (pkg.error) return <ErrorBox error={pkg.error} />;
  const p = pkg.data!;
  const chosen = p.platforms.find((x) => x.platform === platform)!;
  const tags = [...chosen.hashtags.filter((t) => !removed.includes(t)), ...added];
  const full = tags.length >= chosen.recommended;
  const toggle = (t: string) => (added.includes(t) ? setAdded(added.filter((x) => x !== t)) : setRemoved([...removed, t]));
  const caption = [p.description.trim(), tags.join(' ')].filter(Boolean).join('\n\n');

  return (
    <Card
      title="Export"
      actions={
        <Badge tone="green">
          Approved rev {p.revision}
          {p.durationSec ? ` · ${Math.round(p.durationSec)}s` : ''}
        </Badge>
      }
    >
      <div className="space-y-5">
        <a
          href={p.url}
          download={p.filename}
          className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
        >
          <span aria-hidden="true">⬇</span> Download MP4 <span className="font-normal opacity-80">({p.filename})</span>
        </a>

        <div>
          <p className="label">Caption & hashtags for</p>
          <div role="radiogroup" aria-label="Platform" className="flex flex-wrap gap-2">
            {p.platforms.map((x) => (
              <button
                key={x.platform}
                role="radio"
                aria-checked={platform === x.platform}
                onClick={() => {
                  setPlatform(x.platform);
                  setAdded([]);
                  setRemoved([]);
                }}
                className={`rounded-full px-3 py-1.5 text-sm ${platform === x.platform ? 'bg-brand text-white' : 'bg-slate-100 hover:bg-slate-200'}`}
              >
                {LABEL[x.platform]}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <p className="label">
              Hashtags ({tags.length}/{chosen.recommended} recommended)
            </p>
            <Button variant="ghost" onClick={() => void copy(tags.join(' '), 'Hashtags')}>
              Copy hashtags
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {tags.map((t) => (
              <button
                key={t}
                onClick={() => toggle(t)}
                aria-label={`Remove ${t}`}
                className="rounded-full bg-brand-soft px-2.5 py-1 text-sm text-brand hover:bg-indigo-100"
              >
                {t} <span aria-hidden="true">×</span>
              </button>
            ))}
          </div>
          {[...chosen.alternatives, ...removed].some((a) => !tags.includes(a)) && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted">Swap in:</span>
              {[...new Set([...chosen.alternatives, ...removed])]
                .filter((a) => !tags.includes(a))
                .map((a) => (
                  <button
                    key={a}
                    disabled={full}
                    onClick={() => (removed.includes(a) ? setRemoved(removed.filter((x) => x !== a)) : setAdded([...added, a]))}
                    className="rounded-full border border-line px-2 py-0.5 hover:bg-slate-50 disabled:opacity-40"
                  >
                    + {a}
                  </button>
                ))}
              {full && <span className="text-muted">(remove one to add another)</span>}
            </div>
          )}
          <p className="mt-2 text-xs text-muted">
            {platform === 'YOUTUBE'
              ? 'YouTube shows the first three above the title and ignores all hashtags if there are too many.'
              : `${LABEL[platform]} allows at most ${chosen.recommended} hashtags per post. Specific tags reach the right viewers; broad ones add reach.`}
          </p>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <p className="label">Ready-to-paste caption</p>
            <Button variant="secondary" onClick={() => void copy(caption, 'Caption')}>
              Copy caption
            </Button>
          </div>
          <textarea readOnly aria-label="Caption" className="input min-h-32 font-mono text-xs" value={caption} />
          {platform === 'YOUTUBE' && (
            <p className="mt-1 text-xs text-muted">
              Title: <b>{p.title}</b>{' '}
              <button className="text-brand hover:underline" onClick={() => void copy(p.title, 'Title')}>
                copy
              </button>
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
