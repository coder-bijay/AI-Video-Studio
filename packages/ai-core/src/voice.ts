/**
 * Voice selection (Phase 8): one resolver shared by the API (preview, UI) and the
 * video worker (narration), so what the user hears in a preview is what renders.
 *
 * Precedence for the voice id: content item → project rule override → project → default.
 * Pace: content item → project → 1. Pronunciation: project map, then item entries win.
 */

export const DEFAULT_VOICE_ID = 'EXAVITQu4vr4xnSDxMaL';
/** ElevenLabs `voice_settings.speed` accepts 0.7–1.2. */
export const PACE_MIN = 0.7;
export const PACE_MAX = 1.2;

export interface VoiceOption {
  id: string;
  name: string;
  category: string | null;
  labels: Record<string, string>;
  /** Provider-hosted sample clip; playing it costs nothing. */
  previewUrl: string | null;
}

/** A voice from the provider's shared library: usable once added to the account. */
export interface LibraryVoice extends VoiceOption {
  /** The library owner's public id, needed to add the voice. */
  ownerPublicId: string;
  language: string | null;
  description: string | null;
}

/** Names and descriptions of voices made for children's content (kid characters, kids' storytellers). */
const KIDS_WORDS = /\b(kids?|child(ren)?|children's|cartoon|bedtime|toddlers?|nursery|preschool)\b/i;

/** True for a voice meant for children's videos, judged from its name, description and labels. */
export function isKidsVoice(v: { name: string; description?: string | null; labels?: Record<string, string> }): boolean {
  return KIDS_WORDS.test([v.name, v.description ?? '', ...Object.values(v.labels ?? {})].join(' '));
}

export interface VoiceSettingsInput {
  voiceId?: string | null;
  pace?: number | null;
  pronunciation?: Record<string, string> | null;
}

export type VoiceSource = 'item' | 'override' | 'project' | 'default';

export interface ResolvedVoice {
  voiceId: string;
  pace: number;
  pronunciation: Record<string, string>;
  source: VoiceSource;
}

export interface VoiceResolutionInput {
  /** `Project.settings` JSON: reads `voice` and, for older projects, a bare `voiceId`. */
  projectSettings: Record<string, unknown>;
  /** Project rule overrides; only their `voiceId` key matters here. */
  overrides?: { ruleSetId: string; version: number; override: Record<string, unknown> }[];
  /** `ContentItem.voiceSettings`, or null to inherit everything. */
  item?: VoiceSettingsInput | null;
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clampPace = (p: number) => Math.min(PACE_MAX, Math.max(PACE_MIN, p));

function asMap(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) if (k.trim() && typeof val === 'string' && val.trim()) out[k.trim()] = val.trim();
  return out;
}

export function resolveVoiceSettings(input: VoiceResolutionInput): ResolvedVoice {
  const projectVoice = (input.projectSettings.voice ?? {}) as Record<string, unknown>;
  const projectVoiceId = str(projectVoice.voiceId) ?? str(input.projectSettings.voiceId);

  // Same deterministic order as assembleContext: later overrides win.
  let overrideVoiceId: string | null = null;
  const sorted = [...(input.overrides ?? [])].sort((a, b) => a.ruleSetId.localeCompare(b.ruleSetId) || a.version - b.version);
  for (const o of sorted) overrideVoiceId = str(o.override.voiceId) ?? overrideVoiceId;

  const itemVoiceId = str(input.item?.voiceId);
  const [voiceId, source]: [string, VoiceSource] = itemVoiceId
    ? [itemVoiceId, 'item']
    : overrideVoiceId
      ? [overrideVoiceId, 'override']
      : projectVoiceId
        ? [projectVoiceId, 'project']
        : [DEFAULT_VOICE_ID, 'default'];

  return {
    voiceId,
    source,
    pace: clampPace(num(input.item?.pace) ?? num(projectVoice.pace) ?? 1),
    pronunciation: { ...asMap(projectVoice.pronunciation), ...asMap(input.item?.pronunciation) },
  };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Replaces whole words/phrases with their spoken form, case-insensitively, in one pass
 * (so a replacement is never itself replaced). Word boundaries are Unicode-aware, which
 * matters for Devanagari, where `\b` does not work.
 */
export function applyPronunciation(text: string, map: Record<string, string>): string {
  const keys = Object.keys(map).filter((k) => k.trim());
  if (!keys.length || !text) return text;
  const lookup = new Map(keys.map((k) => [k.toLocaleLowerCase(), map[k]!]));
  const alternatives = [...keys].sort((a, b) => b.length - a.length).map(escapeRe);
  const re = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${alternatives.join('|')})(?![\\p{L}\\p{M}\\p{N}])`, 'giu');
  return text.replace(re, (m) => lookup.get(m.toLocaleLowerCase()) ?? m);
}

/** Reuse key for generated narration: same voice model, language, voice, pace and spoken text ⇒ same audio. */
export function narrationKey(model: string, language: string, voice: Pick<ResolvedVoice, 'voiceId' | 'pace'>, spokenText: string): string {
  return `${model}|${language}|${voice.voiceId}|pace=${voice.pace}|${spokenText}`;
}
