'use client';

import {
  type BrandKit,
  CAPTION_STYLE_LABELS,
  CAPTION_STYLES,
  DEFAULT_ACCENT,
} from '@uvs/validation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useSaveProjectBrand } from './api';
import { brandFromDraft, type Draft, draftOf } from './brand-draft';

const outline = '0 0 3px #000, 0 0 3px #000, 0 0 3px #000';

/** A small 9:16 frame showing the title, a caption and the end card in the chosen look. */
function Preview({ d }: { d: Draft }) {
  const accent = /^#[0-9a-f]{6}$/i.test(d.accentColor) ? d.accentColor : DEFAULT_ACCENT;
  const caption =
    d.captionStyle === 'BOX'
      ? { color: '#fff', background: 'rgba(0,0,0,0.7)', padding: '1px 4px' }
      : { color: d.captionStyle === 'ACCENT' ? accent : '#fff', textShadow: outline };
  return (
    <div
      aria-label="Brand kit preview"
      className="relative flex h-56 w-32 shrink-0 flex-col items-center justify-between overflow-hidden rounded-md bg-gradient-to-b from-sky-700 via-slate-600 to-emerald-800 p-2 text-center text-[10px] font-bold"
    >
      <span className="mt-6" style={{ color: accent, textShadow: outline, fontSize: 13 }}>
        Your title
      </span>
      {d.endCard.trim() ? (
        <span className="text-[11px]" style={{ color: accent, textShadow: outline }}>
          {d.endCard.trim()}
        </span>
      ) : null}
      <span className="mb-8" style={caption}>
        A caption line
      </span>
    </div>
  );
}

/**
 * The project's brand kit: one accent colour (title, end card and thumbnail headline), how
 * captions are drawn, and a closing line. Used by every new render of the project, autopilot
 * too; videos already made keep their look.
 */
export function BrandKitSection({
  projectId,
  brand,
  archived,
}: {
  projectId: string;
  brand: BrandKit | null | undefined;
  archived: boolean;
}) {
  const [d, setD] = useState<Draft>(() => draftOf(brand));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useSaveProjectBrand(projectId);
  const set = (patch: Partial<Draft>) => {
    setD((x) => ({ ...x, ...patch }));
    setSaved(false);
  };
  const submit = (next: BrandKit | null) => {
    setError(null);
    save.mutate(next, {
      onSuccess: (p) => {
        setD(draftOf(p.settings.brand));
        setSaved(true);
      },
      onError: (e) => {
        setError(e.message);
      },
    });
  };
  const hexOk = /^#[0-9a-f]{6}$/i.test(d.accentColor);

  return (
    <section className="mt-10 max-w-2xl rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
      <h2 className="font-semibold">Brand kit</h2>
      <p className="mt-1 mb-4 text-sm text-zinc-500">
        Your look for every new video in this project, autopilot too. Videos already made keep
        theirs.
      </p>
      <div className="flex flex-wrap gap-6">
        <form
          className="min-w-64 flex-1 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const r = brandFromDraft(d);
            if ('error' in r) {
              setError(r.error);
              return;
            }
            submit(r.brand);
          }}
        >
          <label className="block text-sm font-medium">
            Accent colour
            <span className="mt-1 flex items-center gap-2">
              <input
                type="color"
                aria-label="Pick the accent colour"
                value={hexOk ? d.accentColor.toLowerCase() : DEFAULT_ACCENT.toLowerCase()}
                onChange={(e) => {
                  set({ accentColor: e.target.value.toUpperCase() });
                }}
                className="h-8 w-10 cursor-pointer rounded border border-zinc-300 dark:border-zinc-700"
              />
              <input
                type="text"
                value={d.accentColor}
                maxLength={7}
                onChange={(e) => {
                  set({ accentColor: e.target.value });
                }}
                className="w-28 rounded-lg border border-zinc-300 bg-white px-2 py-1 font-mono text-sm dark:border-zinc-700 dark:bg-zinc-900"
              />
            </span>
            <span className="mt-1 block text-xs font-normal text-zinc-500">
              Used for the title, the end card and the thumbnail headline.
            </span>
          </label>
          <fieldset>
            <legend className="mb-1 text-sm font-medium">Captions</legend>
            <div className="flex flex-col gap-1 text-sm">
              {CAPTION_STYLES.map((s) => (
                <label key={s} className="inline-flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="caption-style"
                    checked={d.captionStyle === s}
                    onChange={() => {
                      set({ captionStyle: s });
                    }}
                  />
                  {CAPTION_STYLE_LABELS[s]}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block text-sm font-medium">
            End card (optional)
            <input
              type="text"
              maxLength={60}
              value={d.endCard}
              placeholder="Follow for more"
              onChange={(e) => {
                set({ endCard: e.target.value });
              }}
              className="mt-1 block w-full rounded-lg border border-zinc-300 bg-white px-2 py-1 text-sm font-normal dark:border-zinc-700 dark:bg-zinc-900"
            />
            <span className="mt-1 block text-xs font-normal text-zinc-500">
              Shown over the last seconds of each video.
            </span>
          </label>
          {error ? (
            <p role="alert" className="text-sm text-red-700 dark:text-red-400">
              {error}
            </p>
          ) : null}
          {saved ? (
            <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
              Saved. New renders use this look.
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" disabled={archived || save.isPending}>
              Save brand kit
            </Button>
            {brand ? (
              <Button
                type="button"
                variant="secondary"
                disabled={archived || save.isPending}
                onClick={() => {
                  submit(null);
                }}
              >
                Remove
              </Button>
            ) : null}
          </div>
        </form>
        <Preview d={d} />
      </div>
    </section>
  );
}
