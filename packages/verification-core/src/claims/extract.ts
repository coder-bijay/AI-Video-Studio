import type { EvidenceSource } from './evaluate.js';
import { coverage, isTimeSensitive, jaccard, splitSentences } from './text.js';

export interface ExtractedClaim {
  text: string;
  timeSensitive: boolean;
  /** Sources containing this statement or a near duplicate of it. */
  sourceIds: string[];
}

const QUESTION = /\?\s*$/;
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/**
 * Atomic claim candidates from research material (P06-BE-02): declarative sentences quoted in
 * the snapshot's sources, de-duplicated and ranked by topic relevance and corroboration.
 * Claims are never invented: every candidate is a sentence that exists in a source.
 */
export function extractClaims(
  topic: string,
  sources: EvidenceSource[],
  max = 10,
): ExtractedClaim[] {
  const groups: { text: string; sourceIds: Set<string>; first: number }[] = [];
  let order = 0;
  for (const src of sources) {
    if ((src.status !== 'OK' && src.status !== 'STALE') || src.flagged) continue;
    for (const excerpt of src.excerpts) {
      for (const sentence of splitSentences(excerpt)) {
        const n = words(sentence);
        if (n < 5 || n > 45 || QUESTION.test(sentence) || !/[.!]$/.test(sentence)) continue;
        const g = groups.find((x) => jaccard(x.text, sentence) >= 0.6);
        if (g) g.sourceIds.add(src.id);
        else groups.push({ text: sentence, sourceIds: new Set([src.id]), first: order++ });
      }
    }
  }
  return groups
    .map((g) => ({ g, score: g.sourceIds.size + coverage(topic, g.text) * 2 }))
    .sort((a, b) => b.score - a.score || a.g.first - b.g.first)
    .slice(0, max)
    .map(({ g }) => ({
      text: g.text,
      timeSensitive: isTimeSensitive(g.text),
      sourceIds: [...g.sourceIds],
    }));
}
