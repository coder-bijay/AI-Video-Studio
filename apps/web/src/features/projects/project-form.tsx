'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ApiError } from '@uvs/api-client';
import { CONTENT_CATEGORIES, LANGUAGES, VIDEO_MODES } from '@uvs/shared-types';
import { type ReactNode, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Icon } from '@/components/ui/icons';
import { SelectField, TextareaField } from '@/components/ui/select';
import { CATEGORY_LABELS, LANGUAGE_LABELS } from '@/lib/labels';
import { MODE_INFO } from '@/features/briefs/modes';
import { useAudiences } from '@/features/rules/api';
import { CATEGORY_ART, gradient } from './category-art';
import type { Project, ProjectInput } from './api';

const formSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required').max(120),
    description: z.string().trim().max(2000),
    category: z.enum(CONTENT_CATEGORIES, { error: 'Pick a category' }),
    languages: z.array(z.enum(LANGUAGES)).min(1, 'Pick at least one language'),
    defaultLanguage: z.enum(LANGUAGES),
    visualStyle: z.string().trim().max(1000),
    audienceProfileId: z.string(),
    targetDurationSec: z
      .string()
      .trim()
      .refine(
        (v) => v === '' || (/^\d+$/.test(v) && +v >= 10 && +v <= 600),
        'Between 10 and 600 seconds',
      ),
  })
  .refine((v) => v.languages.includes(v.defaultLanguage), {
    error: 'Default language must be one of the selected languages',
    path: ['defaultLanguage'],
  });
type FormValues = z.infer<typeof formSchema>;

const STYLE_IDEAS = [
  {
    label: 'Bright & flat',
    value: 'Bright flat illustrations with bold colours and simple shapes',
    swatch: 'linear-gradient(135deg,#ffc53d,#ff6b6b)',
  },
  {
    label: 'Cinematic',
    value: 'Cinematic and moody: deep shadows, warm highlights, slow camera moves',
    swatch: 'linear-gradient(135deg,#f59e0b,#1e1b4b)',
  },
  {
    label: 'Storybook',
    value: 'Soft hand-drawn storybook look with watercolour textures',
    swatch: 'linear-gradient(135deg,#a7f3d0,#818cf8)',
  },
  {
    label: 'Clean studio',
    value: 'Clean studio look: white backdrop, crisp product lighting',
    swatch: 'linear-gradient(135deg,#f8fafc,#94a3b8)',
  },
  {
    label: 'Neon night',
    value: 'Neon night colours, glowing outlines, fast energetic cuts',
    swatch: 'linear-gradient(135deg,#22d3ee,#d946ef)',
  },
];

const DURATIONS = [
  { sec: 15, label: '15s', hint: 'A quick hook' },
  { sec: 30, label: '30s', hint: 'One idea, told well' },
  { sec: 60, label: '60s', hint: 'The usual short' },
  { sec: 90, label: '90s', hint: 'Room for a story' },
  { sec: 180, label: '3 min', hint: 'A full explainer' },
  { sec: 300, label: '5 min', hint: 'Long, with chapters' },
];

function Section({
  step,
  title,
  help,
  children,
}: {
  step: number;
  title: string;
  help: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-zinc-200/80 bg-white p-5 shadow-[0_1px_2px_rgb(16_13_34/0.04)] sm:p-6 dark:border-zinc-800 dark:bg-zinc-900">
      <header className="mb-5 flex gap-3.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-ink-900 font-display text-sm font-bold text-white dark:bg-indigo-600">
          {step}
        </span>
        <div>
          <h2 className="font-display text-lg leading-tight font-bold">{title}</h2>
          <p className="mt-0.5 text-sm text-zinc-500">{help}</p>
        </div>
      </header>
      <div className="flex flex-col gap-5">{children}</div>
    </section>
  );
}

/** Live card that shows the project as it is being set up, and what can be made in it. */
function ProjectPreview({
  values,
  audiences,
}: {
  values: Partial<FormValues>;
  audiences: { id: string; name: string }[] | undefined;
}) {
  const art = values.category ? CATEGORY_ART[values.category] : null;
  const audience = audiences?.find((a) => a.id === values.audienceProfileId)?.name;
  const seconds = values.targetDurationSec ? Number(values.targetDurationSec) : null;
  return (
    <aside className="hidden flex-col gap-4 lg:sticky lg:top-20 lg:flex" aria-label="Preview">
      <div className="overflow-hidden rounded-2xl bg-white shadow-[0_20px_50px_-24px_rgb(16_13_34/0.45)] ring-1 ring-zinc-200/80 dark:bg-zinc-900 dark:ring-zinc-800">
        <div
          className="relative flex aspect-[16/10] flex-col justify-end overflow-hidden p-5 text-white transition-[background] duration-500"
          style={{ background: art ? gradient(art) : 'linear-gradient(135deg,#383163,#100d22)' }}
        >
          <Icon
            name={art?.icon ?? 'play'}
            className="absolute -top-6 -right-6 size-44 text-white/15"
            strokeWidth={1.25}
          />
          <span className="absolute top-4 left-4 rounded-full bg-black/25 px-2.5 py-1 text-[11px] font-semibold backdrop-blur">
            {values.category ? CATEGORY_LABELS[values.category] : 'Preview'}
          </span>
          <p className="font-display text-2xl leading-tight font-extrabold break-words drop-shadow-sm">
            {values.name?.trim() || 'Your new project'}
          </p>
          <p className="mt-1 line-clamp-2 text-sm text-white/80">
            {values.description?.trim() || 'Add a description to see it here.'}
          </p>
        </div>
        <dl className="grid grid-cols-3 divide-x divide-zinc-100 text-center text-xs dark:divide-zinc-800">
          <div className="px-2 py-3">
            <dt className="text-zinc-500">Languages</dt>
            <dd className="mt-0.5 font-semibold">
              {values.languages?.length
                ? values.languages.map((l) => LANGUAGE_LABELS[l].split(' ')[0]).join(', ')
                : 'None yet'}
            </dd>
          </div>
          <div className="px-2 py-3">
            <dt className="text-zinc-500">Length</dt>
            <dd className="mt-0.5 font-semibold tabular-nums">
              {seconds ? `${String(seconds)} s` : 'Auto'}
            </dd>
          </div>
          <div className="px-2 py-3">
            <dt className="text-zinc-500">Audience</dt>
            <dd className="mt-0.5 truncate font-semibold">{audience ?? 'Everyone'}</dd>
          </div>
        </dl>
      </div>

      <div className="rounded-2xl border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <h2 className="font-display text-base font-bold">Then make videos your way</h2>
        <p className="mt-0.5 text-xs text-zinc-500">
          Each video in this project can start from any of these.
        </p>
        <ul className="mt-4 grid gap-3">
          {VIDEO_MODES.map((m) => {
            const info = MODE_INFO[m];
            return (
              <li key={m} className="flex items-center gap-3 text-sm">
                <span
                  className="grid size-8 shrink-0 place-items-center rounded-lg text-white"
                  style={{ background: `linear-gradient(135deg, ${info.from}, ${info.to})` }}
                >
                  <Icon name={info.icon} className="size-4" />
                </span>
                <span className="font-medium">{info.label}</span>
              </li>
            );
          })}
        </ul>
        <div className="mt-5 grid grid-cols-2 gap-2 border-t border-zinc-100 pt-4 text-xs dark:border-zinc-800">
          <div className="rounded-xl bg-ink-900 p-3 text-white">
            <p className="flex items-center gap-1.5 font-semibold">
              <Icon name="sparkles" className="size-3.5 text-sun" />
              Auto
            </p>
            <p className="mt-1 text-indigo-100/75">
              Runs every step and hands you a finished video.
            </p>
          </div>
          <div className="rounded-xl bg-zinc-100 p-3 dark:bg-zinc-800">
            <p className="flex items-center gap-1.5 font-semibold">
              <Icon name="steps" className="size-3.5 text-indigo-600" />
              Manual
            </p>
            <p className="mt-1 text-zinc-500">
              You edit the script, visuals and voice step by step.
            </p>
          </div>
          <p className="col-span-2 text-zinc-500">
            You choose Auto or Manual for each video when you add it.
          </p>
        </div>
      </div>
    </aside>
  );
}

export function ProjectForm({
  initial,
  submitLabel,
  onSubmit,
  preview = false,
}: {
  initial?: Project | undefined;
  /** Show the live project card and the ways to make videos beside the form. */
  preview?: boolean;
  submitLabel: string;
  onSubmit: (input: ProjectInput) => Promise<unknown>;
}) {
  const [serverError, setServerError] = useState<string | null>(null);
  const audiences = useAudiences(true);
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: initial?.name ?? '',
      description: initial?.description ?? '',
      category: initial?.category,
      languages: initial?.languages ?? ['en'],
      defaultLanguage: initial?.defaultLanguage ?? 'en',
      visualStyle: initial?.visualStyle ?? '',
      audienceProfileId: initial?.audienceProfileId ?? '',
      targetDurationSec: initial?.settings.targetDurationSec?.toString() ?? '',
    },
  });

  const submit = async (v: FormValues) => {
    setServerError(null);
    const settings = { ...(initial?.settings ?? {}) };
    if (v.targetDurationSec) settings.targetDurationSec = Number(v.targetDurationSec);
    else delete settings.targetDurationSec;
    try {
      await onSubmit({
        name: v.name,
        description: v.description,
        category: v.category,
        languages: v.languages,
        defaultLanguage: v.defaultLanguage,
        visualStyle: v.visualStyle,
        audienceProfileId: v.audienceProfileId || null,
        settings,
      });
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Could not save the project.');
    }
  };

  const v = watch();
  const durationPreset = (n: number) => {
    setValue('targetDurationSec', String(n), { shouldDirty: true, shouldValidate: true });
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(submit)(e)}
      className={`grid items-start gap-6 ${preview ? 'lg:grid-cols-[minmax(0,1fr)_340px] xl:gap-8' : 'max-w-3xl'}`}
      noValidate
    >
      <div className="flex min-w-0 flex-col gap-5">
        <Section
          step={1}
          title="Name it"
          help="What people will know this channel, topic or series by."
        >
          <Field
            label="Name"
            placeholder="e.g. Cat Facts"
            error={errors.name?.message}
            className="text-base"
            {...register('name')}
          />
          <TextareaField
            label="Description"
            hint="What this channel, topic or series is about."
            placeholder="e.g. Surprising facts about cats, one short video a day."
            error={errors.description?.message}
            {...register('description')}
          />
        </Section>

        <Section
          step={2}
          title="Pick a category"
          help="It shapes research, tone and safety checks for every video."
        >
          <fieldset aria-describedby={errors.category ? 'category-error' : undefined}>
            <legend className="sr-only">Category</legend>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {CONTENT_CATEGORIES.map((c) => {
                const art = CATEGORY_ART[c];
                return (
                  <label
                    key={c}
                    className="group relative flex cursor-pointer flex-col gap-2.5 rounded-xl border border-zinc-200 bg-white p-3 text-sm font-medium transition hover:-translate-y-0.5 hover:border-zinc-300 hover:shadow-md has-checked:border-indigo-500 has-checked:bg-indigo-50/60 has-checked:shadow-[0_0_0_3px_rgb(99_102_241/0.15)] has-focus-visible:ring-2 has-focus-visible:ring-indigo-500 dark:border-zinc-800 dark:bg-zinc-900 dark:has-checked:bg-indigo-950/40"
                  >
                    <input
                      type="radio"
                      value={c}
                      className="peer sr-only"
                      {...register('category')}
                    />
                    <span
                      className="grid size-10 place-items-center rounded-lg text-white shadow-sm transition group-hover:scale-105"
                      style={{ background: gradient(art) }}
                    >
                      <Icon name={art.icon} className="size-5" />
                    </span>
                    <span className="leading-snug">{CATEGORY_LABELS[c]}</span>
                    <span className="absolute top-2.5 right-2.5 hidden size-5 animate-pop place-items-center rounded-full bg-indigo-600 text-white peer-checked:grid">
                      <Icon name="check" className="size-3.5" strokeWidth={2.5} />
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          {errors.category ? (
            <p id="category-error" className="text-sm text-red-600 dark:text-red-400">
              {errors.category.message}
            </p>
          ) : null}
        </Section>

        <Section
          step={3}
          title="Choose who it's for"
          help="Languages for narration and captions, and the audience to write for."
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1.5 text-sm font-medium">Languages</legend>
            <div className="flex flex-wrap gap-2">
              {LANGUAGES.map((l) => (
                <label
                  key={l}
                  className="flex cursor-pointer items-center gap-2 rounded-full border border-zinc-300 bg-white px-3.5 py-1.5 text-sm transition hover:border-zinc-400 has-checked:border-indigo-600 has-checked:bg-indigo-600 has-checked:text-white has-focus-visible:ring-2 has-focus-visible:ring-indigo-500 has-focus-visible:ring-offset-2 dark:border-zinc-700 dark:bg-zinc-900"
                >
                  <input
                    type="checkbox"
                    value={l}
                    className="peer sr-only"
                    {...register('languages')}
                  />
                  <Icon name="globe" className="size-4 peer-checked:hidden" />
                  <Icon
                    name="check"
                    className="hidden size-4 peer-checked:block"
                    strokeWidth={2.5}
                  />
                  {LANGUAGE_LABELS[l]}
                </label>
              ))}
            </div>
            {errors.languages ? (
              <p className="text-sm text-red-600 dark:text-red-400">{errors.languages.message}</p>
            ) : null}
          </fieldset>
          <div className="grid gap-5 sm:grid-cols-2">
            <SelectField
              label="Default language"
              error={errors.defaultLanguage?.message}
              {...register('defaultLanguage')}
            >
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {LANGUAGE_LABELS[l]}
                </option>
              ))}
            </SelectField>
            <SelectField
              // Remount once options exist so the saved selection is shown, not the first option.
              key={audiences.isSuccess ? 'loaded' : 'loading'}
              label="Audience profile"
              hint={
                audiences.isError
                  ? 'Could not load audience profiles.'
                  : 'Child audiences add stricter safety rules automatically.'
              }
              disabled={audiences.isPending}
              error={errors.audienceProfileId?.message}
              {...register('audienceProfileId')}
            >
              <option value="">None (workspace defaults)</option>
              {audiences.data
                ?.filter((a) => !a.archived || a.id === initial?.audienceProfileId)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                    {a.archived ? ' (archived)' : ''}
                  </option>
                ))}
            </SelectField>
          </div>
        </Section>

        <Section
          step={4}
          title="Set the look and length"
          help="Defaults for every video. You can change them per video later."
        >
          <div className="flex flex-col gap-2">
            <TextareaField
              label="Visual style"
              hint="Describe your own look, or start from an idea below."
              error={errors.visualStyle?.message}
              {...register('visualStyle')}
            />
            <div className="flex flex-wrap gap-2" role="group" aria-label="Style ideas">
              {STYLE_IDEAS.map((idea) => {
                const on = v.visualStyle.trim() === idea.value;
                return (
                  <button
                    key={idea.label}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setValue('visualStyle', idea.value, {
                        shouldDirty: true,
                        shouldValidate: true,
                      });
                    }}
                    className={`flex items-center gap-2 rounded-full border py-1 pr-3 pl-1 text-xs font-medium transition ${on ? 'border-indigo-500 bg-indigo-50 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200' : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'}`}
                  >
                    <span
                      className="size-5 rounded-full"
                      style={{ background: idea.swatch }}
                      aria-hidden
                    />
                    {idea.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-52">
                <Field
                  label="Target length (seconds)"
                  inputMode="numeric"
                  placeholder="60"
                  error={errors.targetDurationSec?.message}
                  {...register('targetDurationSec')}
                />
              </div>
              <div className="flex gap-1.5 pb-0.5" role="group" aria-label="Common lengths">
                {DURATIONS.map((d) => {
                  const on = v.targetDurationSec === String(d.sec);
                  return (
                    <button
                      key={d.sec}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        durationPreset(d.sec);
                      }}
                      className={`rounded-lg border px-3 py-2 text-xs font-semibold tabular-nums transition ${on ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'}`}
                      title={d.hint}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </Section>

        {serverError ? (
          <p
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300"
          >
            {serverError}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-4">
          <Button
            type="submit"
            className="px-6 py-3 text-base"
            disabled={isSubmitting || (!!initial && !isDirty)}
          >
            {isSubmitting ? 'Saving…' : submitLabel}
          </Button>
          {preview ? (
            <p className="text-sm text-zinc-500">You can change all of this later in Settings.</p>
          ) : null}
        </div>
      </div>

      {preview ? <ProjectPreview values={v} audiences={audiences.data} /> : null}
    </form>
  );
}
