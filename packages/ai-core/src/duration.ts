/**
 * Keeps a generated script at the length the user asked for. Models drift (a "30 s" script with
 * 75 s of scenes), so scene durations are rescaled proportionally to the target and rounded to
 * half seconds, with a floor so no scene becomes too short to read.
 */
export const MIN_SCENE_SEC = 2;

export function fitSceneDurations<T extends { durationSec: number }>(scenes: readonly T[], targetSec: number): T[] {
  if (!scenes.length || !(targetSec > 0)) return scenes.map((s) => ({ ...s }));
  const total = scenes.reduce((n, s) => n + s.durationSec, 0);
  // Already within 10 %: leave the model's pacing alone.
  if (total > 0 && Math.abs(total - targetSec) <= targetSec * 0.1) return scenes.map((s) => ({ ...s }));
  const scale = total > 0 ? targetSec / total : 0;
  const even = targetSec / scenes.length;
  const out = scenes.map((s) => ({ ...s, durationSec: Math.max(MIN_SCENE_SEC, Math.round((total > 0 ? s.durationSec * scale : even) * 2) / 2) }));
  // Put the rounding remainder on the longest scene so the sum matches when the floor allows it.
  const diff = targetSec - out.reduce((n, s) => n + s.durationSec, 0);
  const longest = out.reduce((best, s, i) => (s.durationSec > out[best]!.durationSec ? i : best), 0);
  const fixed = out[longest]!.durationSec + diff;
  if (fixed >= MIN_SCENE_SEC) out[longest]!.durationSec = fixed;
  return out;
}

/** About 2.5 spoken words per second is a comfortable narration pace for short-form video. */
export const WORDS_PER_SECOND = 2.5;
