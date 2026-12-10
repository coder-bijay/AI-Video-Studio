import { CLAP_WORD, type SongPlan } from './plan.js';

export type SongEffectKind = 'MEOW' | 'CLAP';
export interface SongEffect {
  kind: SongEffectKind;
  at: number;
}

const MEOW_WORD = /म्याउँ|म्याउ|बिरालो|meow|kitten|\bcat\b/i;

/**
 * Sound effects that follow the words: a "meow" after a spoken line or answer that names the
 * cat, and four claps on the beat after one that asks for clapping. Effects land just after the
 * line, in the time the plan leaves after it, so they never cover a voice. Sung lines get none: the tune
 * already carries them.
 */
export function autoEffects(plan: SongPlan): SongEffect[] {
  const out: SongEffect[] = [];
  for (const line of plan.lines) {
    if (line.kind === 'SUNG' || line.words.length === 0) continue;
    const spokenEnd = line.words[line.words.length - 1]?.end ?? line.end;
    if (CLAP_WORD.test(line.text)) {
      // Claps on the next four beats after the words end.
      const first = Math.ceil((spokenEnd + 0.05) / plan.beat) * plan.beat;
      for (let k = 0; k < 4; k++) out.push({ kind: 'CLAP', at: first + k * plan.beat });
    } else if (MEOW_WORD.test(line.text)) {
      out.push({ kind: 'MEOW', at: spokenEnd + 0.1 });
    }
  }
  return out.filter((e) => e.at < plan.total - 0.3);
}
