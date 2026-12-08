import { type ContentIntent, detectBrief } from '@uvs/ai-core';
import type { VideoMode } from '@uvs/shared-types';
import { type VideoBrief, videoBriefSchema } from '@uvs/validation';

/**
 * Mode and brief for an item created from a chat request. What the user wrote is read
 * conservatively; anything that does not validate is simply left out, never guessed.
 */
export function briefFromRequest(
  request: string,
  intent: ContentIntent,
): { mode: VideoMode; brief: VideoBrief } {
  const d = detectBrief(request, intent);
  const parsed = videoBriefSchema.safeParse({
    durationSec: d.durationSec,
    script: d.script,
    steps: d.steps,
    hook: d.hook,
    cta: d.cta,
    reference: { url: d.referenceUrl, notes: '' },
    product: d.mode === 'PRODUCT' ? { name: d.productName ?? intent.title.slice(0, 120) } : null,
    music: 'AUTO',
    autopilot: d.autopilot,
  });
  const brief = parsed.success
    ? parsed.data
    : videoBriefSchema.parse({ durationSec: d.durationSec, autopilot: d.autopilot });
  // EXACT_BRIEF without a script it can follow falls back to BRIEF; FOOTAGE waits for assets.
  const mode = d.mode === 'EXACT_BRIEF' && !brief.script ? 'BRIEF' : d.mode;
  return { mode, brief };
}
