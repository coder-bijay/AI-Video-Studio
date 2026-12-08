export interface Pronunciation {
  term: string;
  say: string;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Replace whole-word terms with how they should be said, before text goes to the voice provider.
 * Subtitles keep the original spelling.
 */
export function applyPronunciations(text: string, rules: Pronunciation[]): string {
  let out = text;
  for (const r of [...rules].sort((a, b) => b.term.length - a.term.length)) {
    if (!r.term.trim()) continue;
    out = out.replace(
      new RegExp(`(?<![\\p{L}\\p{N}])${escape(r.term)}(?![\\p{L}\\p{N}])`, 'giu'),
      r.say,
    );
  }
  return out;
}
