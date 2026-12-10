import type { AnimalSound } from './animal-sounds.js';
import { CLAP_WORD, type SongPlan } from './plan.js';

export type SongEffectKind = 'MEOW' | 'CLAP' | AnimalSound;
export interface SongEffect {
  kind: SongEffectKind;
  at: number;
}

/**
 * Which animal call follows a spoken line or an answer. A sound word (म्याउँ, भुक्, हम्बा, गर्र)
 * brings its call after any spoken line; the animal's name brings it only after an answer
 * (or, for the cat, any spoken line, as before), so a recap that names the animal many times
 * is not drowned in calls.
 */
const CALLS: { kind: 'MEOW' | AnimalSound; sound: RegExp; name: RegExp }[] = [
  { kind: 'MEOW', sound: /म्याउँ|म्याउ|meow/i, name: /बिरालो|kitten|\bcat\b/i },
  { kind: 'BARK', sound: /भुक्|भुकभुक|woof/i, name: /कुकुर|\bdog\b|puppy/i },
  { kind: 'MOO', sound: /हम्बा|\bmoo\b/i, name: /गाई|\bcow\b/i },
  { kind: 'TRUMPET', sound: /प्वाँ|toot/i, name: /हात्ती|elephant/i },
  { kind: 'ROAR', sound: /गर्र|\broar\b|\bgrr+\b/i, name: /बाघ|tiger/i },
];

function callFor(kind: string, text: string): 'MEOW' | AnimalSound | null {
  for (const c of CALLS) {
    if (c.sound.test(text)) return c.kind;
    // The cat keeps its old rule: a spoken line naming it gets a meow.
    if (c.name.test(text) && (kind === 'RESPONSE' || c.kind === 'MEOW')) return c.kind;
  }
  return null;
}

/**
 * Sound effects that follow the words: an animal's call after a spoken line or answer about it,
 * and four claps on the beat after one that asks for clapping. Effects land just after the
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
    } else {
      const call = callFor(line.kind, line.text);
      if (call) out.push({ kind: call, at: spokenEnd + 0.1 });
    }
  }
  return out.filter((e) => e.at < plan.total - 0.3);
}
