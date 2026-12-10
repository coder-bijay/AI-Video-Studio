/**
 * "Fact check follows the prompt" (P23-08): how many facts, tips or steps the user asked for, and
 * of what, so the script gives exactly that many ("5 facts about cats" → 5 facts).
 */
export interface RequestedCount {
  count: number;
  noun: string;
}

const WORDS: Record<string, number> = {
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  तीन: 3,
  चार: 4,
  पाँच: 5,
  पाच: 5,
  छ: 6,
  सात: 7,
  आठ: 8,
  नौ: 9,
  दस: 10,
};
const NOUNS =
  'facts?|tips?|reasons?|things?|ways?|steps?|ideas?|mistakes?|secrets?|benefits?|myths?|questions?|signs?|habits?|rules?|tricks?|examples?|features?';
const NE_NOUNS = 'तथ्य|तथ्यहरू|कुरा|कुराहरू|उपाय|उपायहरू|कारण|कारणहरू|सुझाव|सुझावहरू|तरिका|तरिकाहरू';
const devanagariDigits = (s: string) =>
  s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));

const EN = new RegExp(
  `\\b(?:top\\s+)?(\\d{1,2}|${Object.keys(WORDS)
    .filter((w) => /^[a-z]/.test(w))
    .join('|')})\\s+(?:[a-z'-]+\\s+){0,2}?(${NOUNS})\\b`,
  'i',
);
const TOP = /\btop\s+(\d{1,2})\b/i;
const NE = new RegExp(
  `(\\d{1,2}|${Object.keys(WORDS)
    .filter((w) => !/^[a-z]/.test(w))
    .join('|')})\\s*(?:वटा\\s*)?(?:[^\\s]+\\s+){0,2}?(${NE_NOUNS})`,
  'u',
);

/** The count the prompt asks for (2–15), or null when it asks for none. */
export function requestedCount(text: string): RequestedCount | null {
  const t = devanagariDigits(text);
  const m = EN.exec(t) ?? NE.exec(t);
  let count: number | null = null;
  let noun = '';
  if (m) {
    const raw = (m[1] ?? '').toLowerCase();
    count = /^\d+$/.test(raw) ? Number(raw) : (WORDS[raw] ?? null);
    noun = (m[2] ?? '').toLowerCase();
  } else {
    const top = TOP.exec(t);
    if (top) {
      count = Number(top[1]);
      noun = 'items';
    }
  }
  if (count === null || count < 2 || count > 15) return null;
  return { count, noun };
}
