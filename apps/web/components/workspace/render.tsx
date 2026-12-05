'use client';
import { TEMPLATE_IDS, type TemplateId } from '@avs/shared-types';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Card, Empty } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtSeconds } from '@/lib/flow';
import { errorText, useUI } from '@/lib/store';
import type { ContentItem } from './types';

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
  const render = useMutation({
    mutationFn: () => api.post<{ videoId: string; jobId: string }>(`/script-versions/${latest!.id}/generate-video`, opts),
    onSuccess: (r) => onStarted(r.videoId, r.jobId),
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
                {l === 'ne' ? 'Nepali' : 'English'}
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
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={opts.captions} onChange={(e) => setOpts({ ...opts, captions: e.target.checked })} />
            Burn in captions
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={opts.titleCard} onChange={(e) => setOpts({ ...opts, titleCard: e.target.checked })} />
            Title strip
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={opts.useItemMedia} onChange={(e) => setOpts({ ...opts, useItemMedia: e.target.checked })} />
            Use my photos & videos ({item.mediaAssetIds.length})
          </label>
        </div>
        <Button className="w-full sm:w-auto" loading={render.isPending} onClick={() => render.mutate()}>
          🎬 Make the video
        </Button>
        <p className="text-xs text-muted">Rendering runs in the background (usually under a minute). You can change any scene afterwards.</p>
      </div>
    </Card>
  );
}
