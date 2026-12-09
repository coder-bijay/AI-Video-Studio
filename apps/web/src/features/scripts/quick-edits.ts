import type { ScriptContent } from './api';
import { MAX_SCENE_SEC, MIN_SCENE_SEC } from './timeline';

/**
 * One-click edits to a whole script (P24-06). Each is a plain, predictable rewrite of timing,
 * transitions or music, with no AI involved and no words changed, so its result is exactly what
 * the label says and undo brings the script back.
 */
export const QUICK_EDITS = {
  tighter: {
    label: 'Tighter',
    hint: 'Every scene 20 % shorter (narration still fits), and the closing line is dropped.',
  },
  faster: {
    label: 'Faster pace',
    hint: 'Hard cuts between scenes, scenes 15 % shorter, music 15 bpm faster.',
  },
  calmer: {
    label: 'Calmer',
    hint: 'Soft fades, scenes 15 % longer, calm music 15 bpm slower.',
  },
  noMusic: { label: 'No music', hint: 'Narration and sound effects only.' },
} as const;
export type QuickEdit = keyof typeof QUICK_EDITS;

const sec = (n: number) =>
  Math.min(MAX_SCENE_SEC, Math.max(MIN_SCENE_SEC, Math.round(n * 10) / 10));
const bpm = (n: number) => Math.min(180, Math.max(60, Math.round(n)));

export function applyQuickEdit(c: ScriptContent, edit: QuickEdit): ScriptContent {
  switch (edit) {
    case 'tighter': {
      const kept = c.scenes.length > 1 ? c.scenes.filter((s) => s.kind !== 'ENDING') : c.scenes;
      return {
        ...c,
        ending: kept.length === c.scenes.length ? c.ending : '',
        scenes: (kept.length ? kept : c.scenes).map((s) => ({
          ...s,
          durationSec: sec(s.durationSec * 0.8),
        })),
      };
    }
    case 'faster':
      return {
        ...c,
        scenes: c.scenes.map((s, i) => ({
          ...s,
          durationSec: sec(s.durationSec * 0.85),
          transition: i === 0 ? s.transition : 'CUT',
        })),
        music: c.music.mood === 'NONE' ? c.music : { ...c.music, bpm: bpm(c.music.bpm + 15) },
      };
    case 'calmer':
      return {
        ...c,
        scenes: c.scenes.map((s, i) => ({
          ...s,
          durationSec: sec(s.durationSec * 1.15),
          transition: i === 0 ? s.transition : 'FADE',
        })),
        music: { mood: 'CALM', bpm: bpm(c.music.bpm - 15) },
      };
    case 'noMusic':
      return { ...c, music: { ...c.music, mood: 'NONE' } };
  }
}
