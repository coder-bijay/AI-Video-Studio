import { lyricTokens, syllableCount } from './devanagari.js';

/**
 * Sing-along songs (kids rhymes): lyric lines laid onto half-bars (two beats) at a steady tempo, each word with a
 * note of an original pentatonic tune, plus spoken lines and call-and-response hooks that leave
 * room for children to answer. Pure: the same input always gives the same plan.
 */

export type SongSectionKind = 'SUNG' | 'SPOKEN' | 'CALL';
export type Chord = 'C' | 'F' | 'G' | 'Am';

export interface SongSectionInput {
  /** Stable id, used for chapters and Shorts (e.g. "verse-2"). */
  id: string;
  /** Chapter title and on-screen heading. */
  title: string;
  kind: SongSectionKind;
  /** SUNG and SPOKEN: the lines in order. */
  lines?: string[];
  /** CALL: the question, the pause (beats) children answer in, and the answer. */
  call?: string;
  response?: string;
  waitBeats?: number;
  /** Bars of music with no voice before the section (an intro, a breath between verses); halves allowed. */
  leadInBars?: number;
}

export type SongLineKind = 'SUNG' | 'SPOKEN' | 'CALL' | 'WAIT' | 'RESPONSE' | 'INSTRUMENTAL';

export interface SongWord {
  /** Letters only: what is sung or spoken. */
  text: string;
  /** As shown in the lyrics, with punctuation. */
  shown: string;
  start: number;
  end: number;
  /** MIDI note for sung words; null when spoken. */
  note: number | null;
  /** Start time of each syllable (the lead instrument plays one note per syllable). */
  syllables: number[];
}

export interface SongLine {
  kind: SongLineKind;
  section: string;
  text: string;
  start: number;
  end: number;
  /** Length in half-bars (two beats each). Lines start on half-bars, sections on whole bars. */
  halves: number;
  /** One chord per half-bar. */
  chords: Chord[];
  words: SongWord[];
}

export interface SongSection {
  id: string;
  title: string;
  kind: SongSectionKind;
  start: number;
  end: number;
}

export interface SongPlan {
  bpm: number;
  beat: number;
  bar: number;
  lines: SongLine[];
  sections: SongSection[];
  total: number;
}

/** Spoken lengths, measured from the synthesized voice: `key(section, line)` → seconds. */
export type SpokenLengths = Record<string, number>;
export const spokenKey = (section: string, line: number | 'call' | 'response') =>
  `${section}:${String(line)}`;

const MEOW = /^(म्याउँ|म्याउ|meow|miau)$/i;
/** Lines that ask children to clap get a bar of claps after them. */
export const CLAP_WORD = /ताली|clap/i;

// Original tunes over C major pentatonic (C D E G A). The last note of each template is its
// cadence: 64 (open), 62 (half close), 67 (lifted), 60 (home).
const TEMPLATES: { notes: number[]; end: number; chords: Chord[] }[] = [
  { notes: [67, 67, 64, 69, 67, 64, 62], end: 64, chords: ['C', 'Am'] },
  { notes: [67, 69, 67, 64, 62, 64, 62], end: 62, chords: ['F', 'G'] },
  { notes: [69, 69, 72, 69, 67, 69, 67], end: 67, chords: ['F', 'C'] },
  { notes: [67, 64, 62, 64, 62, 60, 62], end: 60, chords: ['G', 'C'] },
];
const MEOW_MOTIF = [72, 69, 72, 69, 67, 69];

/** Notes for a line: the template's opening notes, ending on its cadence note. */
export function lineMelody(words: string[], position: number, last: boolean): number[] {
  if (words.length > 0 && words.every((w) => MEOW.test(w)))
    return words.map((_, i) => MEOW_MOTIF[i % MEOW_MOTIF.length] ?? 72);
  const t = TEMPLATES[last ? 3 : position % 4] ?? TEMPLATES[0];
  if (!t) return [];
  return words.map((_, i) =>
    i === words.length - 1 ? t.end : (t.notes[i % t.notes.length] ?? t.end),
  );
}

/** Chords for a line, one per half-bar: the template's first chord, landing on its last one. */
function lineChords(words: string[], position: number, last: boolean, halves: number): Chord[] {
  const meow = words.length > 0 && words.every((w) => MEOW.test(w));
  const pattern: Chord[] = meow
    ? ['C', 'F']
    : (TEMPLATES[last ? 3 : position % 4]?.chords ?? ['C', 'G']);
  const first = pattern[0] ?? 'C';
  const end = pattern[pattern.length - 1] ?? 'C';
  if (halves === 1) return [last ? 'C' : first];
  const split = Math.ceil(halves / 2);
  return Array.from({ length: halves }, (_, i) => (i < split ? first : end));
}

/**
 * Eighth-note slots for each syllable of a sung line: one each, then the spare slots lengthen the
 * last syllable of the line and of each word (from the end), leaving a breath at the end. A line
 * lasts whole half-bars (four eighths), at least a full bar.
 */
export function syllableSlots(sylPerWord: number[]): { halves: number; slots: number[][] } {
  const total = sylPerWord.reduce((a, b) => a + b, 0);
  const halves = Math.max(2, Math.ceil((total + 1) / 4));
  const room = halves * 4;
  const slots = sylPerWord.map((n) => Array.from({ length: n }, () => 1));
  let spare = room - total - Math.min(2, room - total);
  const lastWord = slots[slots.length - 1];
  if (lastWord && spare > 0) {
    const add = Math.min(spare, 3);
    lastWord[lastWord.length - 1] = (lastWord[lastWord.length - 1] ?? 1) + add;
    spare -= add;
  }
  for (let k = slots.length - 2; spare > 0 && slots.length > 1; k--) {
    if (k < 0) k = slots.length - 2;
    const w = slots[k];
    if (w) {
      w[w.length - 1] = (w[w.length - 1] ?? 1) + 1;
      spare--;
    }
  }
  return { halves, slots };
}

/** Spread spoken words over `seconds`, in proportion to their syllables. */
function spokenWords(text: string, start: number, seconds: number): SongWord[] {
  const tokens = lyricTokens(text);
  const syl = tokens.map((t) => syllableCount(t.sung));
  const total = syl.reduce((a, b) => a + b, 0) || 1;
  let t = start;
  return tokens.map((tok, i) => {
    const d = (seconds * (syl[i] ?? 1)) / total;
    const w: SongWord = {
      text: tok.sung,
      shown: tok.shown,
      start: r3(t),
      end: r3(t + d),
      note: null,
      syllables: [r3(t)],
    };
    t += d;
    return w;
  });
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function planSong(
  sections: SongSectionInput[],
  opts: { bpm: number; spoken: SpokenLengths },
): SongPlan {
  const bpm = Math.min(160, Math.max(70, opts.bpm));
  const beat = 60 / bpm;
  const bar = beat * 4;
  const half = beat * 2;
  const eighth = beat / 2;
  const lines: SongLine[] = [];
  const out: SongSection[] = [];
  let cursor = 0;

  const filler = (kind: 'INSTRUMENTAL' | 'WAIT', section: string, halves: number) => {
    lines.push({
      kind,
      section,
      text: '',
      start: r3(cursor),
      end: r3(cursor + halves * half),
      halves,
      chords: Array.from({ length: halves }, (_, i) =>
        kind === 'WAIT' ? 'G' : i % 2 === 0 ? 'C' : 'G',
      ),
      words: [],
    });
    cursor += halves * half;
  };

  const spokenLine = (kind: SongLineKind, section: string, text: string, key: string) => {
    const seconds = opts.spoken[key];
    if (seconds === undefined) throw new Error(`No spoken length for ${key}`);
    // Spoken lines fill whole half-bars, so the music stays on the beat; a breath after each.
    const claps = CLAP_WORD.test(text) ? 2 : 0;
    const halves = Math.max(1, Math.ceil((seconds + 0.3) / half - 1e-6)) + claps;
    lines.push({
      kind,
      section,
      text,
      start: r3(cursor),
      end: r3(cursor + halves * half),
      halves,
      chords: Array.from({ length: halves }, (_, i) => (Math.floor(i / 2) % 2 === 0 ? 'C' : 'G')),
      words: spokenWords(text, cursor + 0.1, seconds),
    });
    cursor += halves * half;
  };

  for (const s of sections) {
    const start = cursor;
    const leadIn = Math.round((s.leadInBars ?? 0) * 2);
    if (leadIn > 0) filler('INSTRUMENTAL', s.id, leadIn);
    if (s.kind === 'SUNG') {
      const sung = s.lines ?? [];
      let position = 0;
      sung.forEach((text, li) => {
        const tokens = lyricTokens(text);
        const words = tokens.map((t) => t.sung);
        const last = li === sung.length - 1;
        const meow = words.length > 0 && words.every((w) => MEOW.test(w));
        const notes = lineMelody(words, position, last);
        const { halves, slots } = syllableSlots(words.map(syllableCount));
        let slot = 0;
        const sungWords: SongWord[] = tokens.map((tok, wi) => {
          const ws = slots[wi] ?? [1];
          const syllables: number[] = [];
          const begin = slot;
          for (const n of ws) {
            syllables.push(r3(cursor + slot * eighth));
            slot += n;
          }
          return {
            text: tok.sung,
            shown: tok.shown,
            start: r3(cursor + begin * eighth),
            end: r3(cursor + slot * eighth),
            note: notes[wi] ?? 60,
            syllables,
          };
        });
        lines.push({
          kind: 'SUNG',
          section: s.id,
          text,
          start: r3(cursor),
          end: r3(cursor + halves * half),
          halves,
          chords: lineChords(words, position, last, halves),
          words: sungWords,
        });
        cursor += halves * half;
        if (!meow) position++;
      });
    } else if (s.kind === 'SPOKEN') {
      (s.lines ?? []).forEach((text, li) => {
        spokenLine('SPOKEN', s.id, text, spokenKey(s.id, li));
      });
    } else {
      if (!s.call || !s.response) throw new Error(`Section ${s.id} needs a call and a response`);
      spokenLine('CALL', s.id, s.call, spokenKey(s.id, 'call'));
      // The pause children answer in: whole bars, at least the beats asked for.
      filler('WAIT', s.id, Math.max(1, Math.ceil((s.waitBeats ?? 4) / 4)) * 2);
      spokenLine('RESPONSE', s.id, s.response, spokenKey(s.id, 'response'));
    }
    // Sections end on a whole bar, so every section (and its picture) starts on beat one.
    const over = Math.round((cursor - start) / half) % 2;
    if (over) filler('INSTRUMENTAL', s.id, 1);
    out.push({ id: s.id, title: s.title, kind: s.kind, start: r3(start), end: r3(cursor) });
  }
  return { bpm, beat, bar, lines, sections: out, total: r3(cursor) };
}

/** Every sung or spoken line that needs a voice, with the key its measured length is stored under. */
export function voicedLines(
  sections: SongSectionInput[],
): { key: string; text: string; voice: 'NARRATOR' | 'CHORUS' }[] {
  const out: { key: string; text: string; voice: 'NARRATOR' | 'CHORUS' }[] = [];
  for (const s of sections) {
    if (s.kind === 'SPOKEN')
      (s.lines ?? []).forEach((text, i) => {
        out.push({ key: spokenKey(s.id, i), text, voice: 'NARRATOR' });
      });
    if (s.kind === 'CALL') {
      if (s.call) out.push({ key: spokenKey(s.id, 'call'), text: s.call, voice: 'NARRATOR' });
      if (s.response)
        out.push({ key: spokenKey(s.id, 'response'), text: s.response, voice: 'CHORUS' });
    }
  }
  return out;
}
