import type { ScriptContent } from './schema.js';

/** The parts of a reference video's measured rhythm that shape a script (P24-03). */
export interface ReferenceRhythm {
  shotLengths: number[];
  avgShotSec: number;
  pace: 'FAST' | 'MEDIUM' | 'SLOW';
  aspect: string;
}

/** About how fast narration is spoken, to warn when lines outlast the reference's shots. */
const WORDS_PER_SEC = 2.6;
const MAX_SUGGESTIONS = 12;
const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Re-times a script to a reference video's editing rhythm: scene lengths follow the reference's
 * shot lengths in order (repeating when there are more scenes than shots), the cut style follows
 * its pace, and the music tempo leans the same way. Narration is never cut: a scene still runs as
 * long as its line needs, and a suggestion says so. Only timing is borrowed, never content.
 */
export function applyReferenceRhythm(
  content: ScriptContent,
  rhythm: ReferenceRhythm,
): ScriptContent {
  const shots = rhythm.shotLengths.filter((s) => s > 0);
  if (!shots.length) return content;
  let longLines = 0;
  const scenes = content.scenes.map((s, i) => {
    const shot = shots[i % shots.length] ?? rhythm.avgShotSec;
    const durationSec = Math.min(120, Math.max(1, r1(shot)));
    const words = s.narration.split(/\s+/).filter(Boolean).length;
    if (words / WORDS_PER_SEC > durationSec + 0.5) longLines++;
    const transition =
      i === 0
        ? s.transition
        : rhythm.pace === 'FAST'
          ? 'CUT'
          : rhythm.pace === 'SLOW'
            ? 'FADE'
            : i % 3 === 0
              ? 'FADE'
              : 'CUT';
    return { ...s, durationSec, transition } as const;
  });
  const music =
    content.music.mood === 'NONE'
      ? content.music
      : {
          ...content.music,
          bpm:
            rhythm.pace === 'FAST'
              ? Math.max(content.music.bpm, 124)
              : rhythm.pace === 'SLOW'
                ? Math.min(content.music.bpm, 90)
                : content.music.bpm,
        };
  const notes = [
    `Paced like your reference: ${String(shots.length)} shots of about ${String(r1(rhythm.avgShotSec))} s each (${rhythm.pace.toLowerCase()} cutting).`,
  ];
  if (longLines)
    notes.push(
      `${String(longLines)} scene${longLines === 1 ? '' : 's'} have narration longer than the reference's shot, so they run longer. Shorten those lines for a closer match.`,
    );
  if (shots.length > scenes.length)
    notes.push(
      `The reference has ${String(shots.length)} shots and this video ${String(scenes.length)} scenes. Add more images or clips for the same number of cuts.`,
    );
  return {
    ...content,
    scenes,
    music,
    suggestions: [...notes, ...content.suggestions].slice(0, MAX_SUGGESTIONS),
  };
}
