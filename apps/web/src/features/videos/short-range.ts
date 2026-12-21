/** Longest Short, in seconds (the server checks it too). */
export const SHORT_MAX_SECONDS = 60;

interface Timed {
  startSec: number | null;
  durationSec: number | null;
}

/** How long the scenes `from` to `to` (counted from 1) last together; null when not known. */
export function rangeSeconds(scenes: Timed[], from: number, to: number): number | null {
  const first = scenes[from - 1];
  const last = scenes[to - 1];
  if (from > to || !first || !last || first.startSec === null || last.startSec === null)
    return null;
  if (last.durationSec === null) return null;
  // Scenes overlap while one blends into the next.
  const end = Math.min(last.startSec + last.durationSec, scenes[to]?.startSec ?? Infinity);
  return end > first.startSec ? end - first.startSec : null;
}

/** The last scene of the longest Short that starts at `from`; `from` itself when none fits. */
export function longestFit(scenes: Timed[], from: number): number {
  let to = from;
  for (let i = from; i <= scenes.length; i++) {
    const s = rangeSeconds(scenes, from, i);
    if (s === null || s > SHORT_MAX_SECONDS) break;
    to = i;
  }
  return to;
}
