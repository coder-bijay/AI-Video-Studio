'use client';
import type { WatermarkSetting } from '@avs/shared-types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AssetThumb } from '@/components/media-tray';
import { api } from '@/lib/api';
import { errorText, useUI } from '@/lib/store';
import type { UploadedAsset } from '@/lib/upload';

/**
 * The optional watermark on "Make the video": your channel name or logo, small and see-through
 * in a bottom corner of the whole video. Can be kept as the project's default, which auto mode
 * uses too.
 */
export function WatermarkOption({
  projectId,
  value,
  onChange,
  projectDefault,
}: {
  projectId: string;
  value: WatermarkSetting | null;
  onChange: (w: WatermarkSetting | null) => void;
  projectDefault: WatermarkSetting | null;
}) {
  const toast = useUI((s) => s.toast);
  const qc = useQueryClient();
  // Remembered while switched off, so turning it back on restores what was typed.
  const [draft, setDraft] = useState<WatermarkSetting>(value ?? projectDefault ?? { text: '', corner: 'bottom-right' });
  const [kind, setKind] = useState<'text' | 'logo'>(draft.logoAssetId ? 'logo' : 'text');
  const [on, setOn] = useState(value !== null);
  const images = useQuery({
    queryKey: ['assets', projectId, 'IMAGE'],
    queryFn: () => api.get<UploadedAsset[]>(`/assets?projectId=${projectId}&type=IMAGE`),
    enabled: on && kind === 'logo',
  });
  const saveDefault = useMutation({
    mutationFn: (watermark: WatermarkSetting | null) => api.put<{ watermark: WatermarkSetting | null }>(`/projects/${projectId}/watermark`, { watermark }),
    onSuccess: (r) => {
      toast('success', r.watermark ? 'Saved as this project’s watermark — auto mode uses it too' : 'Project watermark removed');
      void qc.invalidateQueries({ queryKey: ['item'] });
    },
    onError: (e) => toast('error', errorText(e)),
  });

  /** What is sent: only the chosen kind, and only when it has content. */
  const clean = (d: WatermarkSetting, k: 'text' | 'logo'): WatermarkSetting | null =>
    k === 'logo'
      ? d.logoAssetId
        ? { logoAssetId: d.logoAssetId, corner: d.corner }
        : null
      : d.text?.trim()
        ? { text: d.text.trim(), corner: d.corner }
        : null;
  const update = (d: WatermarkSetting, k = kind) => {
    setDraft(d);
    setKind(k);
    onChange(clean(d, k));
  };
  const isDefault = JSON.stringify(value) === JSON.stringify(projectDefault) && value !== null;

  return (
    <div className="space-y-2">
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-1"
          checked={on}
          onChange={(e) => {
            setOn(e.target.checked);
            onChange(e.target.checked ? clean(draft, kind) : null);
          }}
        />
        <span>
          <span className="font-medium">Watermark</span>
          <span className="block text-xs text-muted">Your channel name or logo, small and see-through in a bottom corner of the whole video. Optional.</span>
        </span>
      </label>
      {on && (
        <div className="ml-6 space-y-2 rounded-lg border border-line p-3">
          <div role="radiogroup" aria-label="Watermark kind" className="flex gap-1.5">
            {(['text', 'logo'] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => update(draft, k)}
                className={`rounded-full px-3 py-1 text-xs ${kind === k ? 'bg-brand text-white' : 'bg-slate-100'}`}
              >
                {k === 'text' ? 'Text' : 'Logo image'}
              </button>
            ))}
          </div>
          {kind === 'text' ? (
            <input
              className="input"
              aria-label="Watermark text"
              maxLength={40}
              placeholder="@YourChannel"
              value={draft.text ?? ''}
              onChange={(e) => update({ ...draft, text: e.target.value })}
            />
          ) : images.isLoading ? (
            <p className="text-xs text-muted">Loading your images…</p>
          ) : (images.data ?? []).length === 0 ? (
            <p className="text-xs text-muted">
              No images in this project yet. Upload your logo in Photos &amp; clips (a PNG with a clear background looks best).
            </p>
          ) : (
            <div role="radiogroup" aria-label="Logo image" className="flex flex-wrap gap-2">
              {(images.data ?? []).map((a) => (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={draft.logoAssetId === a.id}
                  aria-label={`Use image ${a.tags.filter((t) => t !== 'upload').join(', ') || a.id} as logo`}
                  onClick={() => update({ ...draft, logoAssetId: a.id })}
                  className={`h-14 w-14 overflow-hidden rounded-lg border-2 bg-slate-100 ${draft.logoAssetId === a.id ? 'border-brand' : 'border-transparent'}`}
                >
                  <AssetThumb id={a.id} className="object-contain" />
                </button>
              ))}
            </div>
          )}
          {!value && <p className="text-xs text-amber-700">Type the text or pick a logo — until then the video has no watermark.</p>}
          <div role="radiogroup" aria-label="Watermark corner" className="flex gap-1.5">
            {(['bottom-left', 'bottom-right'] as const).map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={draft.corner === c}
                onClick={() => update({ ...draft, corner: c })}
                className={`rounded-full px-3 py-1 text-xs ${draft.corner === c ? 'bg-brand text-white' : 'bg-slate-100'}`}
              >
                {c === 'bottom-left' ? '↙ Bottom left' : 'Bottom right ↘'}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={isDefault}
              disabled={!value || saveDefault.isPending}
              onChange={(e) => saveDefault.mutate(e.target.checked ? value : null)}
            />
            Use this for every video in this project (auto mode too)
          </label>
        </div>
      )}
    </div>
  );
}
