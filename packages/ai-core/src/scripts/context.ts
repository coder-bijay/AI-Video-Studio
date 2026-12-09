import { createHash } from 'node:crypto';
import type { Language, VideoMode } from '@uvs/shared-types';

export interface ScriptClaim {
  id: string;
  text: string;
  type: 'FACTUAL' | 'CREATIVE';
}

/** The parts of the user's brief a script is written from (Phase 15). */
export interface ScriptBrief {
  /** The length the user asked for; null means the workspace default applies. */
  durationSec: number | null;
  script: string;
  steps: string[];
  hook: string;
  cta: string;
  product: {
    name: string;
    brand: string;
    highlights: string[];
    price: string;
    ctaUrl: string | null;
  } | null;
  character: { name: string; description: string } | null;
  /** AUTO, NONE or a mood. */
  music: string;
  soundEffects: boolean;
  /** Style notes only; a reference is never copied. */
  referenceNotes: string;
  hasReference: boolean;
}

/** One of the user's own images or clips, in the order the brief lists them. */
export interface ScriptAsset {
  id: string;
  kind: 'IMAGE' | 'VIDEO';
  title: string;
  tags: string[];
  durationSec: number | null;
}

export const EMPTY_SCRIPT_BRIEF: ScriptBrief = {
  durationSec: null,
  script: '',
  steps: [],
  hook: '',
  cta: '',
  product: null,
  character: null,
  music: 'AUTO',
  soundEffects: true,
  referenceNotes: '',
  hasReference: false,
};

/** Everything a script is generated from (P07-BE-02). Assembled in a fixed order and hashed. */
export interface ScriptContext {
  language: Language;
  mode: VideoMode;
  brief: ScriptBrief;
  assets: ScriptAsset[];
  item: {
    title: string;
    topic: string;
    prompt: string;
    contentType: string | null;
    category: string;
    riskLevel: string | null;
  };
  /** Platform safety, global rules, audience and project overrides, already resolved. */
  rules: {
    safety: Record<string, unknown>;
    style: { tone: string; readingLevel: string; callToAction: string };
    disclosure: { aiGeneratedLabel: boolean };
  };
  defaults: { channelName: string; durationSec: number; visualStyle: string; tone: string };
  audience: {
    name: string;
    ageMin: number | null;
    ageMax: number | null;
    safetyNotes: string;
  } | null;
  template: { customInstructions: string };
  /** Only claims that may be asserted: verified factual claims and creative elements. */
  claims: ScriptClaim[];
  /**
   * false: fact-checking is off for this video (owner decision 2026-12-07); there are no claims and
   * the AI writes facts under CAREFUL_FACT_RULES. Omitted means on (the strict path).
   */
  factCheck?: boolean;
  /** Extra instructions typed for this run (untrusted). */
  instructions: string;
  references: {
    contextSnapshotId: string | null;
    researchSnapshotId: string | null;
    verificationSnapshotId: string | null;
  };
}

const canonical = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v);
};

export const contextHash = (ctx: ScriptContext) =>
  createHash('sha256').update(canonical(ctx)).digest('hex');

/** Fixed field order and trimmed text so the same inputs always give the same context and hash. */
export function assembleScriptContext(ctx: ScriptContext): {
  context: ScriptContext;
  hash: string;
} {
  const context: ScriptContext = {
    ...ctx,
    instructions: ctx.instructions.trim().slice(0, 2000),
    template: { customInstructions: ctx.template.customInstructions.trim().slice(0, 4000) },
    claims: ctx.claims.map((c) => ({ id: c.id, text: c.text.trim(), type: c.type })),
  };
  return { context, hash: contextHash(context) };
}
