import type { GenerationUsage, LlmAdapter } from '../llm.js';
import { LlmError } from '../llm.js';
import type { ScriptContext } from './context.js';
import { scriptTimeoutMs, spokenSeconds } from './length.js';
import {
  buildLengthenScriptPrompt,
  buildReviseScriptPrompt,
  buildScriptPrompt,
  buildTranslatePrompt,
} from './prompt.js';
import { totalDuration } from './schema.js';
import { type ScriptContent, scriptContentSchema } from './schema.js';

export const SCRIPT_SCHEMA_NAME = 'video_script';
export const TRANSLATE_SCHEMA_NAME = 'video_script_translation';

export interface StructureIssue {
  code:
    | 'UNKNOWN_CLAIM'
    | 'FACTUAL_WITHOUT_CLAIM'
    | 'STRUCTURE_MISMATCH'
    | 'WRONG_LANGUAGE'
    | 'UNKNOWN_ASSET'
    | 'NOT_EXACT';
  message: string;
  scene?: number;
}

/**
 * Claim ids must come from the allowed list; factual scenes must cite at least one (P07-BE-04),
 * unless fact-checking is off for the video (`requireClaims` false), when there are no claims.
 */
export function checkClaimReferences(
  content: ScriptContent,
  allowed: Set<string>,
  requireClaims = true,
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
    if (requireClaims && s.factual && !s.claimIds.length)
      issues.push({
        code: 'FACTUAL_WITHOUT_CLAIM',
        message: `Scene ${String(i + 1)} states facts without a verified claim`,
        scene: i,
      });
  });
  return issues;
}

/** Scenes may only show the user's own assets from the brief. */
export function checkAssetReferences(
  content: ScriptContent,
  allowed: Set<string>,
): StructureIssue[] {
  return content.scenes.flatMap((s, i) =>
    s.assetId && !allowed.has(s.assetId)
      ? [
          {
            code: 'UNKNOWN_ASSET' as const,
            message: `Scene ${String(i + 1)} uses an unknown asset`,
            scene: i,
          },
        ]
      : [],
  );
}

const normWords = (s: string) => s.replace(/\s+/g, ' ').trim();

/** EXACT_BRIEF: the narration, joined, is the user's script with only whitespace changed. */
export function checkExactScript(content: ScriptContent, script: string): StructureIssue[] {
  const said = normWords(content.scenes.map((s) => s.narration).join(' '));
  return said === normWords(script)
    ? []
    : [{ code: 'NOT_EXACT', message: 'The narration does not match your script word for word' }];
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

function checkedDraft(ctx: ScriptContext, output: ScriptContent): ScriptContent {
  const content: ScriptContent = { ...output, language: ctx.language, mode: ctx.mode };
  const issues = [
    ...checkClaimReferences(content, new Set(ctx.claims.map((c) => c.id)), ctx.factCheck !== false),
    ...checkAssetReferences(content, new Set(ctx.assets.map((a) => a.id))),
    ...(ctx.mode === 'EXACT_BRIEF' ? checkExactScript(content, ctx.brief.script) : []),
  ];
  if (issues.length) throw fail(issues);
  return content;
}

/** More time for a long script; the usual limits otherwise. */
const patience = (targetSec: number) => {
  const timeoutMs = scriptTimeoutMs(targetSec);
  return timeoutMs ? { timeoutMs } : {};
};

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
    ...patience(ctx.defaults.durationSec),
    ...(signal ? { signal } : {}),
  });
  return { content: checkedDraft(ctx, output), usage };
}

/**
 * Rewrites a draft that failed the traceability checks (claims, numbers, wording), with the same
 * structural validation as a fresh draft. The caller re-runs its checks on the result.
 */
export async function reviseScript(
  llm: LlmAdapter,
  ctx: ScriptContext,
  draft: ScriptContent,
  problems: string[],
  signal?: AbortSignal,
): Promise<{ content: ScriptContent; usage: GenerationUsage }> {
  const { system, input } = buildReviseScriptPrompt(ctx, draft, problems);
  const { output, usage } = await llm.generateStructured({
    system,
    input,
    schema: scriptContentSchema,
    schemaName: SCRIPT_SCHEMA_NAME,
    ...patience(ctx.defaults.durationSec),
    ...(signal ? { signal } : {}),
  });
  return { content: checkedDraft(ctx, output), usage };
}

/** Asks once for a fuller version of a draft that is too short for the asked length. */
export async function lengthenScript(
  llm: LlmAdapter,
  ctx: ScriptContext,
  draft: ScriptContent,
  signal?: AbortSignal,
): Promise<{ content: ScriptContent; usage: GenerationUsage }> {
  const { system, input } = buildLengthenScriptPrompt(ctx, draft, spokenSeconds(draft));
  const { output, usage } = await llm.generateStructured({
    system,
    input,
    schema: scriptContentSchema,
    schemaName: SCRIPT_SCHEMA_NAME,
    ...patience(ctx.defaults.durationSec),
    ...(signal ? { signal } : {}),
  });
  return { content: checkedDraft(ctx, output), usage };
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
    ...patience(totalDuration(source)),
    ...(signal ? { signal } : {}),
  });
  const content: ScriptContent = { ...output, language: target };
  const issues = checkTranslationConsistency(source, content);
  if (issues.length) throw fail(issues);
  return { content, usage };
}
