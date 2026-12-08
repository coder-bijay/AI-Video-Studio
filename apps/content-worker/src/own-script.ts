import { parsePastedScript, removeUnbackedSentences, StructuredScriptSchema } from '@avs/ai-core';
import type { StructuredScript } from '@avs/shared-types';

/** A pasted script or a completed plan: anything with a hook, CTA and timed scenes of narration. */
type ScriptLike = { hook: string; cta: string; scenes: { narration: string; order: number; durationSec: number }[] };

/**
 * The owner's script or completed plan, minus sentences stating facts no source backed.
 * `changes` lists every removal for the final review.
 */
export function finishOwnScript(script: ScriptLike, unbacked: readonly { text: string }[]): StructuredScript {
  const { scenes, changes } = removeUnbackedSentences(script.scenes, unbacked);
  // The hook and CTA are spoken in the scenes; a removed sentence must not survive there either.
  const gone = (t: string) => changes.some((c) => t.includes(c.removed) || c.removed.includes(t));
  return StructuredScriptSchema.parse({
    ...script,
    hook: script.hook && !gone(script.hook) ? script.hook : (scenes[0]?.narration ?? ''),
    cta: script.cta && !gone(script.cta) ? script.cta : '',
    scenes,
    changes,
  });
}

/** A pasted script split into scenes (no rewrite), minus unbacked sentences. */
export function ownScriptVersion(pasted: string, unbacked: readonly { text: string }[]): StructuredScript {
  return finishOwnScript(parsePastedScript(pasted), unbacked);
}
