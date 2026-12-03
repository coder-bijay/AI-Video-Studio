'use client';

import { ApiError } from '@uvs/api-client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { TextareaField } from '@/components/ui/select';
import type { Audience, AudienceInput } from './api';
import { RulesEditor, violationErrors } from './rules-editor';

const toAge = (v: string): number | null | 'invalid' => {
  if (v.trim() === '') return null;
  return /^\d+$/.test(v.trim()) && +v <= 120 ? Number(v) : 'invalid';
};

export function AudienceForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: Audience | undefined;
  submitLabel: string;
  onSubmit: (input: AudienceInput) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const cur = initial?.current;
  const [name, setName] = useState(initial?.name ?? '');
  const [ageMin, setAgeMin] = useState(cur?.ageMin?.toString() ?? '');
  const [ageMax, setAgeMax] = useState(cur?.ageMax?.toString() ?? '');
  const [readingLevel, setReadingLevel] = useState(cur?.readingLevel ?? '');
  const [tone, setTone] = useState(cur?.tone ?? '');
  const [visualGuidance, setVisualGuidance] = useState(cur?.visualGuidance ?? '');
  const [safetyNotes, setSafetyNotes] = useState(cur?.safetyNotes ?? '');
  const [rules, setRules] = useState(cur?.rules ?? {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const min = toAge(ageMin);
  const max = toAge(ageMax);
  const isChild = typeof max === 'number' && max < 18;

  return (
    <form
      noValidate
      className="flex max-w-2xl flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        const errs: Record<string, string> = {};
        if (!name.trim()) errs.name = 'Name is required';
        if (min === 'invalid') errs.ageMin = 'Enter an age from 0 to 120';
        if (max === 'invalid') errs.ageMax = 'Enter an age from 0 to 120';
        if (typeof min === 'number' && typeof max === 'number' && min > max)
          errs.ageMax = 'Maximum age must not be below minimum age';
        setErrors(errs);
        setServerError(null);
        if (Object.keys(errs).length || min === 'invalid' || max === 'invalid') return;
        setPending(true);
        onSubmit({
          name: name.trim(),
          ageMin: min,
          ageMax: max,
          readingLevel,
          tone,
          visualGuidance,
          safetyNotes,
          rules,
        })
          .catch((err: unknown) => {
            if (err instanceof ApiError) {
              setErrors(violationErrors(err.details));
              setServerError(err.message);
            } else setServerError('Could not save the audience profile.');
          })
          .finally(() => {
            setPending(false);
          });
      }}
    >
      <Field
        label="Name"
        placeholder="e.g. Kids 6–10"
        value={name}
        error={errors.name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Minimum age"
          inputMode="numeric"
          placeholder="Any"
          value={ageMin}
          error={errors.ageMin}
          onChange={(e) => {
            setAgeMin(e.target.value);
          }}
        />
        <Field
          label="Maximum age"
          inputMode="numeric"
          placeholder="Any"
          value={ageMax}
          error={errors.ageMax}
          onChange={(e) => {
            setAgeMax(e.target.value);
          }}
        />
      </div>
      {isChild ? (
        <p
          role="note"
          className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"
        >
          Under-18 audience: content is always age-appropriate, with{' '}
          {max < 13 ? 'no' : 'at most mild'} violence.
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Reading level"
          placeholder="e.g. grade 3"
          value={readingLevel}
          onChange={(e) => {
            setReadingLevel(e.target.value);
          }}
        />
        <Field
          label="Tone"
          placeholder="e.g. warm, curious"
          value={tone}
          onChange={(e) => {
            setTone(e.target.value);
          }}
        />
      </div>
      <TextareaField
        label="Visual guidance"
        value={visualGuidance}
        onChange={(e) => {
          setVisualGuidance(e.target.value);
        }}
      />
      <TextareaField
        label="Safety notes"
        value={safetyNotes}
        onChange={(e) => {
          setSafetyNotes(e.target.value);
        }}
      />
      <details className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
        <summary className="cursor-pointer text-sm font-medium">
          Additional rules for this audience
        </summary>
        <div className="mt-4">
          <RulesEditor
            sections={['safety', 'verification']}
            value={rules}
            onChange={setRules}
            errors={errors}
          />
        </div>
      </details>
      {serverError ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {serverError}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving…' : submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}
