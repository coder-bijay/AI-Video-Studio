const STOP = new Set(
  `a an the and or but if of to in on at by for with from as is are was were be been being it its this that these
  those there their they them he she his her we our you your i not no do does did can could may might will would
  shall should has have had than then so such very also about into over under more most some any each which who whom
  what when where why how all just only own same too s t`.split(/\s+/),
);
const NEGATION =
  /\b(not|no|never|none|cannot|can't|isn't|aren't|wasn't|weren't|doesn't|don't|didn't|won't|neither|nor)\b/i;

/** Crude stemmer: enough to match "purrs"/"purring"/"purr" without a dependency. */
const stem = (w: string) =>
  w.length > 4 ? w.replace(/(ing|edly|ed|es|ly|s)$/, '') : w.replace(/s$/, '');

export const contentTokens = (s: string): string[] => {
  const out: string[] = [];
  for (const raw of s.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (!raw || STOP.has(raw) || /^\d+$/.test(raw)) continue;
    out.push(stem(raw));
  }
  return out;
};

export const numbersIn = (s: string): string[] =>
  [...s.replace(/(\d),(\d{3})/g, '$1$2').matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]);

export const isNegated = (s: string) => NEGATION.test(s);

/** Share of the claim's content words found in the sentence (0..1). */
export function coverage(claim: string, sentence: string): number {
  const c = new Set(contentTokens(claim));
  if (!c.size) return 0;
  const s = new Set(contentTokens(sentence));
  let hit = 0;
  for (const t of c) if (s.has(t)) hit += 1;
  return hit / c.size;
}

export function jaccard(a: string, b: string): number {
  const x = new Set(contentTokens(a));
  const y = new Set(contentTokens(b));
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const t of x) if (y.has(t)) inter += 1;
  return inter / (x.size + y.size - inter);
}

export const splitSentences = (text: string): string[] =>
  text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“])/)
    .map((s) => s.trim())
    .filter(Boolean);

/** Normalised form used to detect edits that change a claim's meaning. */
export const normalizeClaim = (s: string) =>
  [...contentTokens(s), ...numbersIn(s), isNegated(s) ? '¬' : ''].filter(Boolean).join(' ');

const TIME_SENSITIVE =
  /\b(19|20)\d{2}\b|\b(currently|current|now|latest|today|recent|recently|this year|price|prices|costs?|available|record|newest)\b/i;
export const isTimeSensitive = (s: string) => TIME_SENSITIVE.test(s);
