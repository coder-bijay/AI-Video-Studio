import { onSubject } from '@avs/ai-core';

/**
 * Auto mode's deeper research round: the AI's planned queries, plus every fact that is still not
 * backed searched on its own (a short fact is often the best query), plus the topic itself.
 * Queries already tried in the first round are skipped; the list is capped to bound cost.
 */
export const DEEPER_MAX_QUERIES = 12;

export function deeperQueries(
  planned: readonly string[],
  claims: readonly { text: string; status: string }[],
  topic: string,
  tried: ReadonlySet<string>,
): string[] {
  const key = (q: string) => q.trim().toLowerCase().replace(/\s+/g, ' ');
  const seen = new Set([...tried].map(key));
  const out: string[] = [];
  const add = (q: string) => {
    const clean = q.trim().replace(/\s+/g, ' ').slice(0, 200);
    if (!clean || seen.has(key(clean)) || out.length >= DEEPER_MAX_QUERIES) return;
    seen.add(key(clean));
    out.push(clean);
  };
  // A fact searched on its own must still name the subject ("They live in prides" → "lions They…").
  for (const c of claims) if (c.status !== 'VERIFIED') add(onSubject(c.text, topic));
  for (const q of planned) add(q);
  add(topic);
  return out;
}
