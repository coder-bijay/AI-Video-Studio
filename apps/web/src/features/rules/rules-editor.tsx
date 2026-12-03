'use client';

import { RISK_LEVELS, type RiskLevel } from '@uvs/shared-types';
import { useId } from 'react';
import { Field } from '@/components/ui/field';
import { SelectField, TextareaField } from '@/components/ui/select';
import type { RulesLayer } from './api';

type Section = keyof RulesLayer;
type SectionValue<S extends Section> = NonNullable<RulesLayer[S]>;

/** Remove empty sections/keys so "blank" always means "inherit". */
export function compactLayer(layer: RulesLayer): RulesLayer {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [section, fields] of Object.entries(layer) as [
    string,
    Record<string, unknown> | undefined,
  ][]) {
    if (!fields) continue;
    const kept = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    if (Object.keys(kept).length) out[section] = kept;
  }
  return out;
}

const toList = (v: string) =>
  v
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
const fromList = (v: string[] | undefined) => (v ?? []).join('\n');
const toInt = (v: string): number | undefined => (/^\d+$/.test(v.trim()) ? Number(v) : undefined);

/**
 * Structured editor for one rules layer. Every field is optional: leaving it blank
 * inherits the value from the layers below. Safety and verification can only be made
 * stricter; the API rejects anything weaker with the exact field that failed.
 */
export function RulesEditor({
  value,
  onChange,
  errors = {},
  sections = ['safety', 'verification', 'style'],
}: {
  /** Which sections to show (audiences edit style through their own fields). */
  sections?: ('safety' | 'verification' | 'style')[];
  value: RulesLayer;
  onChange: (next: RulesLayer) => void;
  /** Field path ("verification.minSourcesPerClaim") → message. */
  errors?: Record<string, string>;
}) {
  const set = <S extends Section, K extends keyof SectionValue<S>>(
    section: S,
    key: K,
    v: SectionValue<S>[K] | undefined,
  ) => {
    onChange(compactLayer({ ...value, [section]: { ...value[section], [key]: v } }));
  };
  const s = value.safety ?? {};
  const ver = value.verification ?? {};
  const st = value.style ?? {};
  const riskId = useId();

  return (
    <div className="flex flex-col gap-6">
      {sections.includes('safety') ? (
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-2 text-base font-semibold">Safety</legend>
          <SelectField
            label="Age-appropriate content"
            value={s.ageAppropriate === undefined ? '' : 'yes'}
            error={errors['safety.ageAppropriate']}
            onChange={(e) => {
              set('safety', 'ageAppropriate', e.target.value ? true : undefined);
            }}
          >
            <option value="">Inherit</option>
            <option value="yes">Required</option>
          </SelectField>
          <SelectField
            label="Maximum violence"
            value={s.maxViolence ?? ''}
            error={errors['safety.maxViolence']}
            onChange={(e) => {
              set('safety', 'maxViolence', (e.target.value || undefined) as typeof s.maxViolence);
            }}
          >
            <option value="">Inherit</option>
            <option value="none">None</option>
            <option value="mild">Mild</option>
            <option value="moderate">Moderate</option>
          </SelectField>
          <TextareaField
            label="Additional disallowed topics"
            hint="One per line. Added to the platform list."
            value={fromList(s.disallowedTopics)}
            onChange={(e) => {
              const l = toList(e.target.value);
              set('safety', 'disallowedTopics', l.length ? l : undefined);
            }}
          />
        </fieldset>
      ) : null}

      {sections.includes('verification') ? (
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-2 text-base font-semibold">Verification</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field
              label="Sources per claim"
              inputMode="numeric"
              placeholder="Inherit"
              value={ver.minSourcesPerClaim?.toString() ?? ''}
              error={errors['verification.minSourcesPerClaim']}
              onChange={(e) => {
                set('verification', 'minSourcesPerClaim', toInt(e.target.value));
              }}
            />
            <Field
              label="Independent sources (high risk)"
              inputMode="numeric"
              placeholder="Inherit"
              value={ver.minIndependentSourcesHighRisk?.toString() ?? ''}
              error={errors['verification.minIndependentSourcesHighRisk']}
              onChange={(e) => {
                set('verification', 'minIndependentSourcesHighRisk', toInt(e.target.value));
              }}
            />
            <Field
              label="Max source age (days)"
              inputMode="numeric"
              placeholder="Inherit"
              value={ver.maxSourceAgeDays?.toString() ?? ''}
              error={errors['verification.maxSourceAgeDays']}
              onChange={(e) => {
                set('verification', 'maxSourceAgeDays', toInt(e.target.value));
              }}
            />
          </div>
          <div role="group" aria-labelledby={riskId} className="flex flex-col gap-2">
            <span id={riskId} className="text-sm font-medium">
              Always require human review for risk levels
            </span>
            <div className="flex flex-wrap gap-4">
              {RISK_LEVELS.map((r) => (
                <label key={r} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-indigo-600"
                    checked={ver.humanReviewRiskLevels?.includes(r) ?? false}
                    onChange={(e) => {
                      const cur = new Set<RiskLevel>(ver.humanReviewRiskLevels ?? []);
                      if (e.target.checked) cur.add(r);
                      else cur.delete(r);
                      set('verification', 'humanReviewRiskLevels', cur.size ? [...cur] : undefined);
                    }}
                  />
                  {r.charAt(0) + r.slice(1).toLowerCase()}
                </label>
              ))}
            </div>
          </div>
        </fieldset>
      ) : null}

      {sections.includes('style') ? (
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-2 text-base font-semibold">Style</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Tone"
              placeholder="Inherit"
              value={st.tone ?? ''}
              onChange={(e) => {
                set('style', 'tone', e.target.value || undefined);
              }}
            />
            <Field
              label="Reading level"
              placeholder="Inherit"
              value={st.readingLevel ?? ''}
              onChange={(e) => {
                set('style', 'readingLevel', e.target.value || undefined);
              }}
            />
          </div>
          <Field
            label="Call to action"
            placeholder="Inherit"
            value={st.callToAction ?? ''}
            onChange={(e) => {
              set('style', 'callToAction', e.target.value || undefined);
            }}
          />
          <TextareaField
            label="Banned phrases"
            hint="One per line."
            value={fromList(st.bannedPhrases)}
            onChange={(e) => {
              const l = toList(e.target.value);
              set('style', 'bannedPhrases', l.length ? l : undefined);
            }}
          />
          <TextareaField
            label="Custom instructions"
            hint="Added after instructions from lower layers."
            value={st.customInstructions ?? ''}
            onChange={(e) => {
              set('style', 'customInstructions', e.target.value || undefined);
            }}
          />
        </fieldset>
      ) : null}
    </div>
  );
}

/** Turn a 422 policy error into per-field messages for the editor. */
export function violationErrors(details: unknown): Record<string, string> {
  if (!Array.isArray(details)) return {};
  const out: Record<string, string> = {};
  for (const d of details as { path?: unknown; reason?: unknown; enforced?: unknown }[]) {
    if (typeof d.path === 'string') {
      out[d.path] =
        `Can only be made stricter than the inherited value (${JSON.stringify(d.enforced)}).`;
    }
  }
  return out;
}
