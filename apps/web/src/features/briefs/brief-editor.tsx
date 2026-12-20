'use client';

import { VIDEO_MODES, type VideoMode } from '@uvs/shared-types';
import { MUSIC_MOODS, type MusicMood, type VideoBrief } from '@uvs/validation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Icon } from '@/components/ui/icons';
import { SelectField, TextareaField } from '@/components/ui/select';
import { useAnalyseAsset, useAnalysedAsset, useAsset } from '@/features/media/api';
import { AssetPicker } from '@/features/media/library';
import { MODE_INFO, MUSIC_LABELS } from './modes';

export interface BriefDraft {
  mode: VideoMode;
  brief: VideoBrief;
}

/** Field errors from the API (`brief.script` → message). */
export type BriefErrors = Partial<Record<string, string>>;

const lines = (s: string) =>
  s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/** Mode cards: what kind of video this is. */
export function ModePicker({
  value,
  onChange,
}: {
  value: VideoMode;
  onChange: (m: VideoMode) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-2.5 font-display text-base font-bold">What are you making?</legend>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {VIDEO_MODES.map((m) => {
          const info = MODE_INFO[m];
          const on = value === m;
          return (
            <label
              key={m}
              className={`group relative flex cursor-pointer gap-3 rounded-xl border bg-white p-3.5 text-sm transition has-focus-visible:ring-2 has-focus-visible:ring-indigo-500 dark:bg-zinc-900 ${on ? 'border-indigo-500 shadow-[0_0_0_3px_rgb(99_102_241/0.15)]' : 'border-zinc-200 hover:-translate-y-0.5 hover:border-zinc-300 hover:shadow-md dark:border-zinc-800 dark:hover:border-zinc-700'}`}
            >
              <input
                type="radio"
                name="video-mode"
                value={m}
                checked={on}
                onChange={() => {
                  onChange(m);
                }}
                className="sr-only"
              />
              <span
                className="grid size-10 shrink-0 place-items-center rounded-lg text-white shadow-sm transition group-hover:scale-105"
                style={{ background: `linear-gradient(135deg, ${info.from}, ${info.to})` }}
              >
                <Icon name={info.icon} className="size-5" />
              </span>
              <span className="min-w-0 pr-5">
                <span className="font-semibold">{info.label}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-zinc-500">
                  {info.hint}
                </span>
                {info.needs ? (
                  <span className="mt-1.5 inline-block rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                    Needs: {info.needs}
                  </span>
                ) : null}
              </span>
              {on ? (
                <span className="absolute top-2.5 right-2.5 grid size-5 animate-pop place-items-center rounded-full bg-indigo-600 text-white">
                  <Icon name="check" className="size-3.5" strokeWidth={2.5} />
                </span>
              ) : null}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

const WORKFLOWS = [
  {
    auto: true,
    label: 'Auto',
    icon: 'sparkles',
    hint: 'Script, visuals, voice and render run on their own, one after another. You get a finished video to review.',
  },
  {
    auto: false,
    label: 'Manual',
    icon: 'steps',
    hint: 'You go step by step: edit the script, pick the visuals and voice, then render when you are happy.',
  },
] as const;

/** An instant as a datetime-local input value, in the browser's time zone. */
const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** Auto (autopilot) or manual: whether the studio runs every step itself or waits for you. */
export function WorkflowSwitch({
  auto,
  onChange,
}: {
  auto: boolean;
  onChange: (auto: boolean) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-2.5 font-display text-base font-bold">How should it be made?</legend>
      <div className="grid gap-2.5 rounded-2xl bg-zinc-100 p-1.5 sm:grid-cols-2 dark:bg-zinc-800/60">
        {WORKFLOWS.map((w) => {
          const on = auto === w.auto;
          return (
            <label
              key={w.label}
              className={`relative flex cursor-pointer gap-3 rounded-xl p-3.5 text-sm transition has-focus-visible:ring-2 has-focus-visible:ring-indigo-500 ${on ? (w.auto ? 'bg-ink-900 text-white shadow-lg' : 'bg-white shadow-md dark:bg-zinc-900') : 'text-zinc-600 hover:bg-white/60 dark:text-zinc-400 dark:hover:bg-zinc-900/50'}`}
            >
              <input
                type="radio"
                name="workflow"
                checked={on}
                onChange={() => {
                  onChange(w.auto);
                }}
                className="sr-only"
              />
              <span
                className={`grid size-10 shrink-0 place-items-center rounded-lg ${on && w.auto ? 'bg-gradient-to-br from-spark to-indigo-500 text-white' : on ? 'bg-indigo-600 text-white' : 'bg-white text-zinc-500 dark:bg-zinc-900'}`}
              >
                <Icon name={w.icon} className="size-5" />
              </span>
              <span>
                <span className="font-semibold">{w.label}</span>
                <span
                  className={`mt-0.5 block text-xs leading-relaxed ${on && w.auto ? 'text-indigo-100/80' : 'text-zinc-500'}`}
                >
                  {w.hint}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function AssetChip({ id, onRemove }: { id: string; onRemove: () => void }) {
  const a = useAsset(id);
  return (
    <li className="flex items-center gap-2 rounded-md border border-zinc-200 px-2 py-1 text-xs dark:border-zinc-800">
      <span className="max-w-48 truncate">
        {a.data ? `${a.data.kind === 'VIDEO' ? 'Clip' : 'Image'} · ${a.data.title}` : 'Loading…'}
      </span>
      <button
        type="button"
        onClick={onRemove}
        className="text-zinc-500 hover:text-red-600"
        aria-label="Remove asset"
      >
        ×
      </button>
    </li>
  );
}

const PACE_LABEL = {
  FAST: 'fast cutting',
  MEDIUM: 'steady cutting',
  SLOW: 'slow, lingering shots',
};

/**
 * A reference video (P24-03): the new video follows its measured rhythm — shot lengths, cut style,
 * tempo. Only the measurements are used; its footage never appears.
 */
function ReferenceVideo({
  id,
  projectId,
  error,
  onChange,
}: {
  id: string | null;
  projectId?: string;
  error?: string;
  onChange: (id: string | null) => void;
}) {
  const [picking, setPicking] = useState(false);
  const a = useAnalysedAsset(id);
  const again = useAnalyseAsset();
  const analysis = a.data?.analysis;
  const r = analysis?.rhythm;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">Match the editing of a video</span>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setPicking(true);
          }}
        >
          {id ? 'Change video' : 'Choose video'}
        </Button>
      </div>
      <p className="text-xs text-zinc-500">
        Upload a video whose pace you like. Its length, frame and cuts are measured, and your video
        is cut to the same rhythm, in the same frame when autopilot renders it. Its footage is never
        used.
      </p>
      {id ? (
        <div className="rounded-md border border-zinc-200 p-2 text-xs dark:border-zinc-800">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate">{a.data ? a.data.title : 'Loading…'}</span>
            <button
              type="button"
              className="text-zinc-500 hover:text-red-600"
              aria-label="Remove reference video"
              onClick={() => {
                onChange(null);
              }}
            >
              ×
            </button>
          </div>
          {analysis?.status === 'PENDING' ? (
            <p className="mt-1 text-zinc-500" role="status">
              Measuring cuts…
            </p>
          ) : r ? (
            <p className="mt-1" data-testid="reference-rhythm">
              {r.durationSec.toFixed(1)} s · {r.aspect} · {r.shotLengths.length} shots of about{' '}
              {r.avgShotSec.toFixed(1)} s · {PACE_LABEL[r.pace]}
            </p>
          ) : a.data ? (
            <p className="mt-1 text-amber-700 dark:text-amber-400">
              {analysis?.error ?? 'Not measured yet.'}{' '}
              <button
                type="button"
                className="underline"
                disabled={again.isPending}
                onClick={() => {
                  if (id) again.mutate(id);
                }}
              >
                Measure it
              </button>
            </p>
          ) : null}
        </div>
      ) : null}
      {error ? <p className="text-sm text-red-600 dark:text-red-400">{error}</p> : null}
      {picking ? (
        <AssetPicker
          kinds={['VIDEO']}
          {...(projectId ? { projectId } : {})}
          onCancel={() => {
            setPicking(false);
          }}
          onPick={(v) => {
            onChange(v.id);
            setPicking(false);
          }}
        />
      ) : null}
    </div>
  );
}

/** Every brief field the chosen mode uses. Controlled: the parent keeps the draft and saves it. */
/** Calm narration runs at about 2.5 words a second (150 a minute). */
const WORDS_PER_SECOND = 2.5;

/**
 * How long a word-for-word script takes to say, and a warning when that is well past the length
 * asked for: the narration is never cut, so the video runs longer than the target.
 */
export function speechHint(script: string, target: number | null | undefined): string {
  const words = script.trim() ? script.trim().split(/\s+/).length : 0;
  if (!words) return '';
  const secs = Math.round(words / WORDS_PER_SECOND);
  const base = ` ${String(words)} words, about ${String(secs)} s to say.`;
  if (target && secs > target * 1.1)
    return `${base} That is longer than the ${String(target)} s target: shorten it by about ${String(Math.ceil((secs - target) * WORDS_PER_SECOND))} words, or raise the length.`;
  return base;
}

export function BriefEditor({
  draft,
  onChange,
  errors = {},
  projectId,
}: {
  draft: BriefDraft;
  onChange: (d: BriefDraft) => void;
  errors?: BriefErrors;
  projectId?: string;
}) {
  const { mode, brief } = draft;
  const [picking, setPicking] = useState(false);
  const set = (patch: Partial<VideoBrief>) => {
    onChange({ mode, brief: { ...brief, ...patch } });
  };
  const usesScript = mode === 'BRIEF' || mode === 'EXACT_BRIEF';
  const usesSteps = mode === 'BRIEF' || mode === 'FOOTAGE' || mode === 'PRODUCT';
  const usesAssets = mode !== 'EXACT_BRIEF' || brief.assetIds.length > 0;
  const product = brief.product ?? {
    name: '',
    brand: '',
    highlights: [],
    price: '',
    ctaUrl: null,
  };

  return (
    <div className="space-y-4">
      <ModePicker
        value={mode}
        onChange={(m) => {
          onChange({ mode: m, brief });
        }}
      />

      <WorkflowSwitch
        auto={brief.autopilot}
        onChange={(autopilot) => {
          set({ autopilot });
        }}
      />
      {brief.autopilot ? (
        <Field
          label="Start on (leave empty to start now)"
          type="datetime-local"
          value={toLocalInput(brief.startAt)}
          error={errors['brief.startAt']}
          onChange={(e) => {
            const at = new Date(e.target.value);
            set({ startAt: Number.isNaN(at.getTime()) ? null : at.toISOString() });
          }}
        />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Length (seconds, up to 600)"
          type="number"
          min={10}
          max={600}
          placeholder="Project default"
          value={brief.durationSec ?? ''}
          error={errors['brief.durationSec']}
          onChange={(e) => {
            set({ durationSec: e.target.value ? Number(e.target.value) : null });
          }}
        />
        <SelectField
          label="Background music"
          value={brief.music}
          onChange={(e) => {
            set({ music: e.target.value as MusicMood });
          }}
          hint="Original music made for this video."
        >
          {MUSIC_MOODS.map((m) => (
            <option key={m} value={m}>
              {MUSIC_LABELS[m]}
            </option>
          ))}
        </SelectField>
        <div className="flex flex-col justify-center gap-2 text-sm">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={brief.soundEffects}
              onChange={(e) => {
                set({ soundEffects: e.target.checked });
              }}
            />
            Sound effects
          </label>
        </div>
      </div>

      {usesScript ? (
        <TextareaField
          label={
            mode === 'EXACT_BRIEF' ? 'Your script (kept word for word)' : 'Your script or notes'
          }
          rows={6}
          value={brief.script}
          error={errors['brief.script']}
          hint={
            mode === 'EXACT_BRIEF'
              ? `Narration follows this exactly. Blank lines start a new scene.${speechHint(brief.script, brief.durationSec)}`
              : 'Used as the backbone; the studio fills in what is missing.'
          }
          onChange={(e) => {
            set({ script: e.target.value });
          }}
        />
      ) : null}

      {usesSteps ? (
        <TextareaField
          label="Steps or scenes (one per line)"
          rows={4}
          value={brief.steps.join('\n')}
          error={errors['brief.steps']}
          onChange={(e) => {
            set({ steps: lines(e.target.value) });
          }}
        />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Hook (optional)"
          placeholder="The first line that grabs attention"
          value={brief.hook}
          error={errors['brief.hook']}
          onChange={(e) => {
            set({ hook: e.target.value });
          }}
        />
        <Field
          label="Call to action (optional)"
          placeholder="e.g. Book a test ride this weekend"
          value={brief.cta}
          error={errors['brief.cta']}
          onChange={(e) => {
            set({ cta: e.target.value });
          }}
        />
      </div>

      {mode === 'PRODUCT' ? (
        <fieldset className="space-y-3 rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
          <legend className="px-1 text-sm font-medium">Product</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Name"
              value={product.name}
              error={errors['brief.product'] ?? errors['brief.product.name']}
              onChange={(e) => {
                set({ product: { ...product, name: e.target.value } });
              }}
            />
            <Field
              label="Brand"
              value={product.brand}
              onChange={(e) => {
                set({ product: { ...product, brand: e.target.value } });
              }}
            />
            <Field
              label="Price, as you want it shown"
              placeholder="e.g. from $4,999 (Dec 2026)"
              value={product.price}
              onChange={(e) => {
                set({ product: { ...product, price: e.target.value } });
              }}
            />
            <Field
              label="Link for the description"
              type="url"
              placeholder="https://"
              value={product.ctaUrl ?? ''}
              error={errors['brief.product.ctaUrl']}
              onChange={(e) => {
                set({ product: { ...product, ctaUrl: e.target.value || null } });
              }}
            />
          </div>
          <TextareaField
            label="Highlights (one per line)"
            hint="Only what you give is said about the product. Factual claims are checked like any other."
            value={product.highlights.join('\n')}
            onChange={(e) => {
              set({ product: { ...product, highlights: lines(e.target.value).slice(0, 8) } });
            }}
          />
        </fieldset>
      ) : null}

      {mode === 'KIDS_RHYME' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Mascot name (optional)"
            placeholder="Left empty, an original one is made up"
            value={brief.character?.name ?? ''}
            onChange={(e) => {
              const name = e.target.value;
              set({
                character: name.trim()
                  ? { name, description: brief.character?.description ?? '' }
                  : null,
              });
            }}
          />
          <Field
            label="Mascot look"
            placeholder="e.g. a round orange owl with big glasses"
            value={brief.character?.description ?? ''}
            disabled={!brief.character}
            onChange={(e) => {
              if (brief.character)
                set({ character: { ...brief.character, description: e.target.value } });
            }}
          />
        </div>
      ) : null}

      {usesAssets ? (
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium">
              Your images and clips {mode === 'FOOTAGE' ? '(required)' : '(optional)'}
            </h3>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setPicking(true);
              }}
            >
              Add media
            </Button>
          </div>
          {brief.assetIds.length ? (
            <ol className="flex flex-wrap gap-2">
              {brief.assetIds.map((id) => (
                <AssetChip
                  key={id}
                  id={id}
                  onRemove={() => {
                    set({ assetIds: brief.assetIds.filter((x) => x !== id) });
                  }}
                />
              ))}
            </ol>
          ) : (
            <p className="text-xs text-zinc-500">
              Used in order, one per scene. Scenes without one get a generated visual.
            </p>
          )}
          {errors['brief.assetIds'] ? (
            <p className="text-sm text-red-600 dark:text-red-400">{errors['brief.assetIds']}</p>
          ) : null}
          {picking ? (
            <AssetPicker
              kinds={['IMAGE', 'VIDEO']}
              {...(projectId ? { projectId } : {})}
              onCancel={() => {
                setPicking(false);
              }}
              onPick={(a) => {
                if (!brief.assetIds.includes(a.id)) set({ assetIds: [...brief.assetIds, a.id] });
                setPicking(false);
              }}
            />
          ) : null}
        </section>
      ) : null}

      <details className="rounded-md border border-zinc-200 p-3 text-sm dark:border-zinc-800">
        <summary className="cursor-pointer font-medium">Style reference (optional)</summary>
        <div className="mt-3 grid gap-3">
          <ReferenceVideo
            id={brief.reference.assetId}
            {...(projectId ? { projectId } : {})}
            {...(errors['brief.reference.assetId']
              ? { error: errors['brief.reference.assetId'] }
              : {})}
            onChange={(assetId) => {
              set({ reference: { ...brief.reference, assetId } });
            }}
          />
          <Field
            label="Reference link"
            type="url"
            placeholder="https://…"
            value={brief.reference.url ?? ''}
            error={errors['brief.reference.url']}
            onChange={(e) => {
              set({ reference: { ...brief.reference, url: e.target.value || null } });
            }}
          />
          <TextareaField
            label="What you like about it"
            hint="A style note only: the link is never fetched or copied, and the video stays original."
            value={brief.reference.notes}
            onChange={(e) => {
              set({ reference: { ...brief.reference, notes: e.target.value } });
            }}
          />
        </div>
      </details>
    </div>
  );
}

/** API validation details → field errors keyed by path. */
export function briefErrors(details: unknown): BriefErrors {
  const out: BriefErrors = {};
  if (!Array.isArray(details)) return out;
  for (const d of details as { path?: unknown; message?: unknown }[]) {
    const path = Array.isArray(d.path)
      ? d.path.join('.')
      : typeof d.path === 'string'
        ? d.path
        : '';
    if (path && typeof d.message === 'string') out[path] ??= d.message;
  }
  return out;
}
