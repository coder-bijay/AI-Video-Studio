import { parsePastedScript, removeUnbackedSentences, StructuredScriptSchema } from '@avs/ai-core';
import type { StructuredScript } from '@avs/shared-types';

/**
 * The script version for an owner's pasted script: their words split into scenes (no rewrite),
 * minus sentences stating facts no source backed. `changes` lists every removal for the final review.
 */
export function ownScriptVersion(pasted: string, unbacked: readonly { text: string }[]): StructuredScript {
  const parsed = parsePastedScript(pasted);
  const { scenes, changes } = removeUnbackedSentences(parsed.scenes, unbacked);
  // The hook and CTA are spoken in the scenes; a removed sentence must not survive there either.
  const gone = (t: string) => changes.some((c) => t.includes(c.removed) || c.removed.includes(t));
  return StructuredScriptSchema.parse({
    ...parsed,
    hook: parsed.hook && !gone(parsed.hook) ? parsed.hook : (scenes[0]?.narration ?? ''),
    cta: parsed.cta && !gone(parsed.cta) ? parsed.cta : '',
    scenes,
    changes,
  });
}
