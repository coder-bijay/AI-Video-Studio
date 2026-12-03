'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ApiError } from '@uvs/api-client';
import { CONTENT_CATEGORIES, LANGUAGES } from '@uvs/shared-types';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { SelectField, TextareaField } from '@/components/ui/select';
import { CATEGORY_LABELS, LANGUAGE_LABELS } from '@/lib/labels';
import { useAudiences } from '@/features/rules/api';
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

export function ProjectForm({
  initial,
  submitLabel,
  onSubmit,
}: {
  initial?: Project | undefined;
  submitLabel: string;
  onSubmit: (input: ProjectInput) => Promise<unknown>;
}) {
  const [serverError, setServerError] = useState<string | null>(null);
  const audiences = useAudiences(true);
  const {
    register,
    handleSubmit,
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

  return (
    <form
      onSubmit={(e) => void handleSubmit(submit)(e)}
      className="flex max-w-2xl flex-col gap-5"
      noValidate
    >
      <Field
        label="Name"
        placeholder="e.g. Cat Facts"
        error={errors.name?.message}
        {...register('name')}
      />
      <TextareaField
        label="Description"
        hint="What this channel, topic or series is about."
        error={errors.description?.message}
        {...register('description')}
      />
      <SelectField
        label="Category"
        error={errors.category?.message}
        defaultValue=""
        {...register('category')}
      >
        <option value="" disabled>
          Select a category
        </option>
        {CONTENT_CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {CATEGORY_LABELS[c]}
          </option>
        ))}
      </SelectField>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">Languages</legend>
        <div className="flex gap-4">
          {LANGUAGES.map((l) => (
            <label key={l} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                value={l}
                className="size-4 accent-indigo-600"
                {...register('languages')}
              />
              {LANGUAGE_LABELS[l]}
            </label>
          ))}
        </div>
        {errors.languages ? (
          <p className="text-sm text-red-600 dark:text-red-400">{errors.languages.message}</p>
        ) : null}
      </fieldset>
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
      <TextareaField
        label="Visual style"
        hint="Look and feel for visuals, e.g. bright flat illustrations."
        error={errors.visualStyle?.message}
        {...register('visualStyle')}
      />
      <Field
        label="Target duration (seconds)"
        inputMode="numeric"
        placeholder="60"
        error={errors.targetDurationSec?.message}
        {...register('targetDurationSec')}
      />
      {serverError ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {serverError}
        </p>
      ) : null}
      <div>
        <Button type="submit" disabled={isSubmitting || (!!initial && !isDirty)}>
          {isSubmitting ? 'Saving…' : submitLabel}
        </Button>
      </div>
    </form>
  );
}
