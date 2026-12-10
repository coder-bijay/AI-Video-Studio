/**
 * Syllables (aksharas) in Nepali and English words, for laying lyrics onto beats.
 * A Devanagari syllable is an independent vowel, or a consonant cluster (joined by virama) with
 * its vowel sign; a final consonant with virama joins the syllable before it.
 */
const INDEPENDENT_VOWEL = /[ऄ-औॠॡ]/;
const CONSONANT = /[क-हक़-य़]/;
const VIRAMA = '्';

export function syllableCount(word: string): number {
  const w = word.normalize('NFC');
  if (/[ऀ-ॿ]/.test(w)) {
    let n = 0;
    // Code points are right here: we look at Devanagari letters and signs one by one.
    const chars = Array.from(w);
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i] ?? '';
      if (INDEPENDENT_VOWEL.test(c)) n++;
      else if (CONSONANT.test(c) && chars[i + 1] !== VIRAMA) n++;
    }
    return Math.max(1, n);
  }
  // English and other Latin text: vowel groups, with a silent final "e".
  const groups = w
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/e$/, '')
    .match(/[aeiouy]+/g);
  return Math.max(1, groups?.length ?? 1);
}

export interface LyricToken {
  /** What is sung or spoken: letters and marks only. */
  sung: string;
  /** What is shown: the word with its punctuation (a joining dash stays on the first word). */
  shown: string;
}

/** Words of a lyric line, one token each; emoji are dropped and "सानो-सानो" is two words. */
export function lyricTokens(line: string): LyricToken[] {
  const out: LyricToken[] = [];
  for (const raw of line.replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, ' ').split(/\s+/)) {
    for (const part of raw.split(/(?<=[-–—])/)) {
      const sung = part.replace(/[^\p{L}\p{M}\p{N}]/gu, '');
      if (sung) out.push({ sung, shown: part.trim() });
    }
  }
  return out;
}
