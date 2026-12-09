'use client';

import type { Watermark, WatermarkPosition } from '@uvs/validation';
import { useAssets } from '@/features/media/api';

export type WatermarkChoice = 'DEFAULT' | 'NONE' | 'TEXT' | 'LOGO';

export interface WatermarkState {
  choice: WatermarkChoice;
  text: string;
  assetId: string;
  position: WatermarkPosition;
  saveAsDefault: boolean;
}

export const initialWatermark: WatermarkState = {
  choice: 'DEFAULT',
  text: '',
  assetId: '',
  position: 'BOTTOM_RIGHT',
  saveAsDefault: false,
};

/**
 * What the render sends: left out (`undefined`) uses the project's default, `null` is none.
 * Returns an error message instead when the choice is incomplete.
 */
export function watermarkFor(w: WatermarkState): Watermark | null | undefined | { error: string } {
  if (w.choice === 'DEFAULT') return undefined;
  if (w.choice === 'NONE') return null;
  if (w.choice === 'TEXT') {
    const text = w.text.trim();
    if (!text) return { error: 'Write the watermark text, or choose no watermark.' };
    return { kind: 'TEXT', text, position: w.position };
  }
  if (!w.assetId) return { error: 'Choose a logo image, or choose no watermark.' };
  return { kind: 'LOGO', assetId: w.assetId, position: w.position };
}

const describe = (w: Watermark | null | undefined) =>
  !w ? 'none' : w.kind === 'TEXT' ? `“${w.text}”` : 'your logo';

export function WatermarkField({
  value,
  onChange,
  projectDefault,
}: {
  value: WatermarkState;
  onChange: (w: WatermarkState) => void;
  projectDefault: Watermark | null | undefined;
}) {
  const images = useAssets({ kind: 'IMAGE' });
  const set = (patch: Partial<WatermarkState>) => {
    onChange({ ...value, ...patch });
  };
  const choices: { value: WatermarkChoice; label: string }[] = [
    { value: 'DEFAULT', label: `Project default (${describe(projectDefault)})` },
    { value: 'NONE', label: 'None' },
    { value: 'TEXT', label: 'Text' },
    { value: 'LOGO', label: 'Logo' },
  ];
  const custom = value.choice === 'TEXT' || value.choice === 'LOGO';
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium">Watermark</legend>
      <div className="flex flex-wrap gap-3 text-sm">
        {choices.map((c) => (
          <label key={c.value} className="inline-flex items-center gap-1.5">
            <input
              type="radio"
              name="watermark"
              value={c.value}
              checked={value.choice === c.value}
              onChange={() => {
                set({ choice: c.value });
              }}
            />
            {c.label}
          </label>
        ))}
      </div>
      {value.choice === 'TEXT' ? (
        <label className="flex flex-col text-xs text-zinc-500">
          Text, e.g. your channel name
          <input
            type="text"
            maxLength={40}
            value={value.text}
            placeholder="@mychannel"
            onChange={(e) => {
              set({ text: e.target.value });
            }}
            className="mt-1 w-64 rounded-md border border-zinc-300 bg-white px-2 py-1 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
          />
        </label>
      ) : null}
      {value.choice === 'LOGO' ? (
        <label className="flex flex-col text-xs text-zinc-500">
          One of your images
          <select
            value={value.assetId}
            onChange={(e) => {
              set({ assetId: e.target.value });
            }}
            className="mt-1 w-64 rounded-md border border-zinc-300 bg-white px-2 py-1 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
          >
            <option value="">Choose an image…</option>
            {(images.data?.items ?? [])
              .filter((a) => a.status === 'READY')
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title || a.filename || a.id}
                </option>
              ))}
          </select>
          {images.data && !images.data.items.length ? (
            <span className="mt-1">Upload a logo in the media library first.</span>
          ) : null}
        </label>
      ) : null}
      {custom ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-xs text-zinc-500">Corner</span>
          {(['BOTTOM_LEFT', 'BOTTOM_RIGHT'] as const).map((p) => (
            <label key={p} className="inline-flex items-center gap-1.5">
              <input
                type="radio"
                name="watermark-position"
                checked={value.position === p}
                onChange={() => {
                  set({ position: p });
                }}
              />
              {p === 'BOTTOM_LEFT' ? 'Bottom left' : 'Bottom right'}
            </label>
          ))}
        </div>
      ) : null}
      {value.choice !== 'DEFAULT' ? (
        <label className="inline-flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={value.saveAsDefault}
            onChange={(e) => {
              set({ saveAsDefault: e.target.checked });
            }}
          />
          Use for every video in this project (autopilot too)
        </label>
      ) : null}
      <p className="text-xs text-zinc-500">
        Small and 70 % opaque in a bottom corner, below the captions, for the whole video.
      </p>
    </fieldset>
  );
}
