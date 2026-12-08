import type { GenerationUsage, LlmAdapter } from '../llm.js';
import { LlmError } from '../llm.js';
import type { ScriptContext } from './context.js';
import { buildScriptPrompt, buildTranslatePrompt } from './prompt.js';
import { type ScriptContent, scriptContentSchema } from './schema.js';

export const SCRIPT_SCHEMA_NAME = 'video_script';
export const TRANSLATE_SCHEMA_NAME = 'video_script_translation';

export interface StructureIssue {
  code: 'UNKNOWN_CLAIM' | 'FACTUAL_WITHOUT_CLAIM' | 'STRUCTURE_MISMATCH' | 'WRONG_LANGUAGE';
  message: string;
  scene?: number;
}

/** Claim ids must come from the allowed list; factual scenes must cite at least one (P07-BE-04). */
export function checkClaimReferences(
  content: ScriptContent,
  allowed: Set<string>,
): StructureIssue[] {
  const issues: StructureIssue[] = [];
  content.scenes.forEach((s, i) => {
    for (const id of s.claimIds)
      if (!allowed.has(id))
        issues.push({
          code: 'UNKNOWN_CLAIM',
          message: `Scene ${String(i + 1)} cites an unknown claim`,
          scene: i,
        });
    if (s.factual && !s.claimIds.length)
      issues.push({
        code: 'FACTUAL_WITHOUT_CLAIM',
        message: `Scene ${String(i + 1)} states facts without a verified claim`,
        scene: i,
      });
  });
  return issues;
}

/** A translation keeps scene count, order, kinds, timing, factual flags and claim ids (P07-QA-02). */
export function checkTranslationConsistency(
  source: ScriptContent,
  t: ScriptContent,
): StructureIssue[] {
  if (source.scenes.length !== t.scenes.length)
    return [
      { code: 'STRUCTURE_MISMATCH', message: 'The translation has a different number of scenes' },
    ];
  const issues: StructureIssue[] = [];
  source.scenes.forEach((s, i) => {
    const x = t.scenes[i];
    if (
      !x ||
      x.kind !== s.kind ||
      x.durationSec !== s.durationSec ||
      x.factual !== s.factual ||
      x.claimIds.join() !== s.claimIds.join()
    )
      issues.push({
        code: 'STRUCTURE_MISMATCH',
        message: `Scene ${String(i + 1)} differs from the source structure`,
        scene: i,
      });
  });
  return issues;
}

const fail = (issues: StructureIssue[]) =>
  new LlmError(`The script failed validation: ${issues.map((i) => i.message).join('; ')}`, true);

export async function generateScript(
  llm: LlmAdapter,
  ctx: ScriptContext,
  signal?: AbortSignal,
): Promise<{ content: ScriptContent; usage: GenerationUsage }> {
  const { system, input } = buildScriptPrompt(ctx);
  const { output, usage } = await llm.generateStructured({
    system,
    input,
    schema: scriptContentSchema,
    schemaName: SCRIPT_SCHEMA_NAME,
    ...(signal ? { signal } : {}),
  });
  const content: ScriptContent = { ...output, language: ctx.language };
  const issues = checkClaimReferences(content, new Set(ctx.claims.map((c) => c.id)));
  if (issues.length) throw fail(issues);
  return { content, usage };
}

export async function translateScript(
  llm: LlmAdapter,
  source: ScriptContent,
  target: 'en' | 'ne',
  signal?: AbortSignal,
): Promise<{ content: ScriptContent; usage: GenerationUsage }> {
  const { system, input } = buildTranslatePrompt(source, target);
  const { output, usage } = await llm.generateStructured({
    system,
    input,
    schema: scriptContentSchema,
    schemaName: TRANSLATE_SCHEMA_NAME,
    ...(signal ? { signal } : {}),
  });
  const content: ScriptContent = { ...output, language: target };
  const issues = checkTranslationConsistency(source, content);
  if (issues.length) throw fail(issues);
  return { content, usage };
}
