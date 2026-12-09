'use client';
import { languageName, projectWatermark, TEMPLATE_IDS, type TemplateId, type WatermarkSetting } from '@avs/shared-types';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Card, Empty } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtSeconds } from '@/lib/flow';
import { errorText, useUI } from '@/lib/store';
import { musicChoice, MusicPicker, type MusicPick } from '@/components/music-picker';
import { RenderPreview } from './render-preview';
import { RevisionChoice, type RenderTarget } from './revision-choice';
import type { ContentItem, Video } from './types';
import { WatermarkOption } from './watermark-option';

const TEMPLATES: Record<TemplateId, { label: string; hint: string }> = {
  clean: { label: 'Clean', hint: 'Dark, soft fades' },
  bold: { label: 'Bold', hint: 'High contrast, hard cuts' },
  kids: { label: 'Kids', hint: 'Bright, boxed text' },
};

/** Step 4 → 5: render the newest script version with the chosen look, voice and media. */
export function RenderCard({ item, onStarted }: { item: ContentItem; onStarted: (videoId: string, jobId: string) => void }) {
  const toast = useUI((s) => s.toast);
  const versions = item.scripts[0]?.versions ?? [];
  const langs = [...new Set(versions.map((v) => v.language))];
  const [lang, setLang] = useState(langs[0] ?? 'en');
  const latest = versions.filter((v) => v.language === lang).sort((a, b) => b.version - a.version)[0];
  const [opts, setOpts] = useState<{ template: TemplateId; captions: boolean; titleCard: boolean; useItemMedia: boolean }>({
    template: 'clean',
    captions: true,
    titleCard: true,
    useItemMedia: true,
  });
  // Starts with the project's default watermark (none unless the owner saved one).
  const projectMark = projectWatermark(item.project.settings);
  const [watermark, setWatermark] = useState<WatermarkSetting | null>(projectMark);
  // Starts with what was chosen on New video (auto → a calm track).
  const [music, setMusic] = useState<MusicPick>(item.music?.off ? 'off' : (item.music?.mood ?? 'calm'));
  const [asking, setAsking] = useState(false);
  // Revisions already made from this script version: a new render asks whether to replace the latest.
  const existing = useQuery({
    queryKey: ['videos', latest?.id],
    queryFn: () => api.get<Video[]>(`/script-versions/${latest!.id}/videos`),
    enabled: !!latest,
  });
  const newest = existing.data?.[0] ?? null;
  const render = useMutation({
    mutationFn: (target: RenderTarget) =>
      api.post<{ videoId: string; jobId: string; sameRevision?: boolean }>(`/script-versions/${latest!.id}/generate-video`, {
        ...opts,
        watermark,
        target,
        music: musicChoice(music) ?? null,
      }),
    onSuccess: (r) => {
      setAsking(false);
      if (r.sameRevision) toast('info', 'Updating the existing revision');
      onStarted(r.videoId, r.jobId);
    },
    onError: (e) => toast('error', errorText(e)),
  });

  if (!latest) return <Empty title="No script yet">Write the script first.</Empty>;
  const seconds = latest.content.scenes.reduce((n, s) => n + s.durationSec, 0);

  return (
    <Card title="Make the video">
      <div className="space-y-4">
        <p className="text-sm text-muted">
          “{latest.content.title}” · script v{latest.version} · {latest.content.scenes.length} scenes · about {fmtSeconds(seconds)}
        </p>
        {langs.length > 1 && (
          <div role="radiogroup" aria-label="Language" className="flex gap-1.5">
            {langs.map((l) => (
              <button
                key={l}
                role="radio"
                aria-checked={lang === l}
                onClick={() => setLang(l)}
                className={`rounded-full px-3 py-1 text-sm ${lang === l ? 'bg-brand text-white' : 'bg-slate-100'}`}
              >
                {languageName(l)}
              </button>
            ))}
          </div>
        )}
        <div>
          <p className="label">Look</p>
          <div role="radiogroup" aria-label="Look" className="grid grid-cols-3 gap-2">
            {TEMPLATE_IDS.map((t) => (
              <button
                key={t}
                role="radio"
                aria-checked={opts.template === t}
                onClick={() => setOpts({ ...opts, template: t })}
                className={`rounded-xl border p-3 text-left ${opts.template === t ? 'border-brand bg-brand-soft' : 'border-line hover:bg-slate-50'}`}
              >
                <span className="block text-sm font-medium">{TEMPLATES[t].label}</span>
                <span className="text-xs text-muted">{TEMPLATES[t].hint}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-5 sm:flex-row">
          <div className="flex-1 space-y-3 text-sm">
            {(
              [
                [
                  'captions',
                  'Burn in captions',
                  'The spoken words appear at the bottom, small, on a soft strip. Most people watch muted, so keep this on. They are part of the video file.',
                ],
                ['titleCard', 'Title strip', 'A band near the top for the first few seconds with the video’s title. Turn off for a cleaner start.'],
                [
                  'useItemMedia',
                  `Use my photos & videos (${item.mediaAssetIds.length})`,
                  item.mediaAssetIds.length
                    ? 'Your own photos and clips go on the first scenes, in the order you added them. Off: every scene uses the animated background.'
                    : 'You added no photos or clips to this video, so scenes use the animated background. Add some in the Idea step or swap any scene later.',
                ],
              ] as const
            ).map(([key, label, hint]) => (
              <label key={key} className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={opts[key]} onChange={(e) => setOpts({ ...opts, [key]: e.target.checked })} />
                <span>
                  <span className="font-medium">{label}</span>
                  <span className="block text-xs text-muted">{hint}</span>
                </span>
              </label>
            ))}
            <MusicPicker value={music} onChange={setMusic} projectId={item.projectId} />
            <WatermarkOption projectId={item.projectId} value={watermark} onChange={setWatermark} projectDefault={projectMark} />
            <p className="text-xs text-muted">The big bold line in the preview is each scene’s headline; you can change it per scene after rendering.</p>
          </div>
          <RenderPreview
            template={opts.template}
            captions={opts.captions}
            titleCard={opts.titleCard}
            watermark={watermark}
            photoId={opts.useItemMedia ? (item.mediaAssetIds[0] ?? null) : null}
            title={latest.content.title}
            headline={latest.content.scenes[0]?.onScreenText ?? latest.content.title}
            narration={latest.content.scenes[0]?.narration ?? ''}
          />
        </div>
        <Button className="w-full sm:w-auto" loading={render.isPending} onClick={() => (newest ? setAsking(true) : render.mutate('new'))}>
          🎬 Make the video
        </Button>
        <RevisionChoice
          open={asking}
          current={newest}
          nextRevision={Math.max(0, ...(existing.data ?? []).map((v) => v.revision)) + 1}
          loading={render.isPending}
          onChoose={(target) => render.mutate(target)}
          onClose={() => setAsking(false)}
        />
        <p className="text-xs text-muted">Rendering runs in the background (usually under a minute). You can change any scene afterwards.</p>
      </div>
    </Card>
  );
}
