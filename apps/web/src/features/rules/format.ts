import type { LayerRef, ResolvedRules } from './api';

export const RULE_FIELD_LABELS: Record<string, string> = {
  'safety.ageAppropriate': 'Age-appropriate content',
  'safety.maxViolence': 'Maximum violence',
  'safety.disallowedTopics': 'Disallowed topics',
  'safety.requireOriginality': 'Originality check',
  'safety.requireRightsCheck': 'Rights check',
  'verification.requireForFactual': 'Verify factual claims (videos with fact-checking on)',
  'verification.minSourcesPerClaim': 'Sources per claim',
  'verification.minIndependentSourcesHighRisk': 'Independent sources (high risk)',
  'verification.maxSourceAgeDays': 'Max source age (days)',
  'verification.humanReviewRiskLevels': 'Human review for risk levels',
  'disclosure.aiGeneratedLabel': 'AI-generated label',
  'style.tone': 'Tone',
  'style.readingLevel': 'Reading level',
  'style.callToAction': 'Call to action',
  'style.bannedPhrases': 'Banned phrases',
  'style.customInstructions': 'Custom instructions',
};

export const SECTION_LABELS: Record<keyof ResolvedRules, string> = {
  safety: 'Safety',
  verification: 'Verification',
  disclosure: 'Disclosure',
  style: 'Style',
};

const titleCase = (s: string) => (/^[A-Z_]+$/.test(s) ? s.charAt(0) + s.slice(1).toLowerCase() : s);

export function formatRuleValue(v: unknown): string {
  if (v === null) return 'No limit';
  if (v === true) return 'Required';
  if (v === false) return 'Off';
  if (Array.isArray(v)) return v.length ? v.map((x) => titleCase(String(x))).join(', ') : '—';
  if (typeof v === 'string') return v === '' ? '—' : v.charAt(0).toUpperCase() + v.slice(1);
  return typeof v === 'number' ? String(v) : JSON.stringify(v);
}

export const LAYER_TONES: Record<LayerRef['kind'], 'neutral' | 'indigo' | 'amber' | 'green'> = {
  platform: 'neutral',
  global: 'indigo',
  audience: 'amber',
  project: 'green',
};

export const LAYER_KIND_LABELS: Record<LayerRef['kind'], string> = {
  platform: 'Platform',
  global: 'Global rule',
  audience: 'Audience',
  project: 'Project',
};
