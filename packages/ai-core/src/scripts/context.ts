import { createHash } from 'node:crypto';
import type { Language } from '@uvs/shared-types';

export interface ScriptClaim {
  id: string;
  text: string;
  type: 'FACTUAL' | 'CREATIVE';
}

/** Everything a script is generated from (P07-BE-02). Assembled in a fixed order and hashed. */
export interface ScriptContext {
  language: Language;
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
