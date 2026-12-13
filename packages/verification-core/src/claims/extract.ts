import type { EvidenceSource } from './evaluate.js';
import { coverage, isTimeSensitive, jaccard, splitSentences } from './text.js';

export interface ExtractedClaim {
  text: string;
  timeSensitive: boolean;
  /** Sources containing this statement or a near duplicate of it. */
  sourceIds: string[];
}

const QUESTION = /\?\s*$/;
/**
 * Marketing and opinion wording ("one of the most feature-packed", "a fresh chapter", "after
 * months of buzz"). Such sentences cannot be checked, so they are not offered as claims.
 */
const OPINION =
  /\b(?:most|best|finest|greatest|ultimate|perfect|stunning|amazing|incredible|impressive|exciting|iconic|legendary|fresh chapter|new benchmark|game[- ]changer|much[- ]awaited|highly anticipated|buzz|speculation|finally|critically|counters with|signals? a)\b/i;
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
        if (OPINION.test(sentence)) continue;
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

/** The parts of a video brief that make factual statements the video will say out loud. */
export interface BriefFacts {
  product?: { name?: string; brand?: string; highlights?: string[]; price?: string } | null;
}

/**
 * Claims taken from the person's own brief (product name, price and highlights): the facts the
 * video will actually state. They are checked first, ahead of sentences picked from the sources,
 * so verification is about what the video says rather than about whatever the pages said.
 */
export function claimsFromBrief(brief: unknown): string[] {
  const b = (brief && typeof brief === 'object' ? brief : {}) as BriefFacts;
  const p = b.product;
  if (!p?.name) return [];
  const name = [p.brand, p.name].filter(Boolean).join(' ').trim();
  const out: string[] = [];
  if (p.price?.trim()) out.push(`The ${name} is priced at ${p.price.trim()}.`);
  for (const h of p.highlights ?? []) {
    const t = h.trim().replace(/[.;,]+$/, '');
    if (t.split(/\s+/).length >= 2) out.push(`The ${name} has ${t}.`);
  }
  return out.slice(0, 8);
}
